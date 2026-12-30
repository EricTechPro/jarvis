package com.nexus.companion.core.network

import com.nexus.companion.core.crypto.CertificateFingerprint
import com.nexus.companion.core.protocol.AuthResponseMessage
import com.nexus.companion.core.protocol.DeviceCloseCodes
import com.nexus.companion.core.protocol.DeviceEnvelope
import com.nexus.companion.core.protocol.DeviceErrorCodes
import com.nexus.companion.core.protocol.HeartbeatEnvelope
import com.nexus.companion.core.protocol.NexusAuthCodec
import com.nexus.companion.core.protocol.NexusProtocolJson
import com.nexus.companion.core.protocol.ParseResult
import com.nexus.companion.core.protocol.ProtocolConstants
import com.nexus.companion.core.protocol.ProtocolError
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString

/**
 * Authenticated pinned-WSS implementation of [DeviceTransport] matching desktop device-server.mjs:
 *   auth_challenge -> auth_response(deviceToken) -> auth_ok -> heartbeat + command/cancel/response envelopes.
 *
 * Non-retryable close codes (4002 bad_auth, 4003 revoked, 4004 superseded, 1003, 1009) stop reconnecting.
 */
class OkHttpDeviceTransport(
    private val deviceId: String,
    private val tokenProvider: suspend () -> String?,
    private val autoReconnect: Boolean = true,
    private val authTimeoutMs: Long = DEFAULT_AUTH_TIMEOUT_MS,
    private val heartbeatIntervalMs: Long = HeartbeatPolicy.INTERVAL_MS,
    private val maxTransientAuthRetries: Int = 3,
    private val nowMs: () -> Long = System::currentTimeMillis,
    private val onRevoked: suspend () -> Unit = {},
    private val clientFactory: (String) -> OkHttpClient = { fp ->
        PinnedTls.createPinnedClient(
            expectedFingerprintHex = fp,
            connectTimeoutMs = 10_000L,
            readTimeoutMs = 0L,
            writeTimeoutMs = 10_000L,
            pingIntervalMs = heartbeatIntervalMs,
        )
    },
    private val scope: CoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.IO),
) : DeviceTransport {
    private val _state = MutableStateFlow<ConnectionState>(ConnectionState.Disconnected)
    override val state: StateFlow<ConnectionState> = _state.asStateFlow()

    private val _incomingEnvelopes = MutableSharedFlow<DeviceEnvelope>(extraBufferCapacity = 32)
    val incomingEnvelopes: SharedFlow<DeviceEnvelope> = _incomingEnvelopes.asSharedFlow()

    @Volatile
    private var activeSocket: WebSocket? = null

    @Volatile
    private var activeSessionId: String? = null

    @Volatile
    private var manualDisconnect = false

    private var connectionLoopJob: Job? = null
    private var heartbeatJob: Job? = null
    private var currentEndpoint: NexusEndpoint? = null

    override suspend fun connect(endpoint: NexusEndpoint) {
        if (!endpoint.isValid()) {
            _state.value = ConnectionState.Error(DeviceErrorCodes.INVALID_MESSAGE, "Invalid host endpoint.")
            return
        }
        val fp = endpoint.hostCertFingerprint?.let(CertificateFingerprint::normalizeHex)
        if (fp == null) {
            _state.value = ConnectionState.Error(
                DeviceErrorCodes.UNAUTHENTICATED,
                "A pinned host certificate fingerprint is required.",
            )
            return
        }
        disconnect("reconnect_requested")
        manualDisconnect = false
        currentEndpoint = endpoint.copy(hostCertFingerprint = fp)

        connectionLoopJob = scope.launch {
            var attempt = 0
            var authTimeoutCount = 0
            while (isActive && !manualDisconnect) {
                val ep = currentEndpoint ?: break
                val outcome = runSingleSession(ep, fp)
                when (outcome) {
                    is SessionOutcome.CleanStop -> break
                    is SessionOutcome.PermanentError -> {
                        if (outcome.revoked) {
                            onRevoked()
                        }
                        _state.value = ConnectionState.Error(outcome.code, outcome.message)
                        break
                    }
                    is SessionOutcome.TransientFailure -> {
                        if (outcome.wasAuthTimeout) {
                            authTimeoutCount += 1
                            if (authTimeoutCount >= maxTransientAuthRetries) {
                                _state.value = ConnectionState.Error(
                                    DeviceErrorCodes.UNAUTHENTICATED,
                                    "Authentication timed out repeatedly.",
                                )
                                break
                            }
                        } else if (outcome.hadAuthenticated) {
                            attempt = 0
                            authTimeoutCount = 0
                        }
                        if (!autoReconnect || manualDisconnect) {
                            _state.value = ConnectionState.Error(outcome.code, outcome.message)
                            break
                        }
                        attempt += 1
                        val delayMs = ReconnectPolicy.delayMsForAttempt(attempt)
                        _state.value = ConnectionState.Reconnecting(
                            attempt = attempt,
                            nextDelayMs = delayMs,
                            reason = outcome.message,
                        )
                        delay(delayMs)
                    }
                }
            }
        }
    }

    override suspend fun send(envelope: DeviceEnvelope): ParseResult<Unit> {
        val ws = activeSocket ?: return ParseResult.Err(
            ProtocolError(DeviceErrorCodes.DEVICE_OFFLINE, "Not connected to Nexus host."),
        )
        if (_state.value !is ConnectionState.Connected) {
            return ParseResult.Err(ProtocolError(DeviceErrorCodes.UNAUTHENTICATED, "Connection is not authenticated."))
        }
        val encoded = when (val res = NexusProtocolJson.encode(envelope)) {
            is ParseResult.Err -> return res
            is ParseResult.Ok -> res.value
        }
        val sent = ws.send(encoded)
        return if (sent) {
            ParseResult.Ok(Unit)
        } else {
            ParseResult.Err(ProtocolError(DeviceErrorCodes.DEVICE_OFFLINE, "Failed to enqueue WebSocket frame."))
        }
    }

    override suspend fun disconnect(reason: String) {
        manualDisconnect = true
        heartbeatJob?.cancel()
        heartbeatJob = null
        val job = connectionLoopJob
        connectionLoopJob = null
        activeSessionId = null
        val ws = activeSocket
        activeSocket = null
        ws?.close(DeviceCloseCodes.NORMAL, truncateUtf8Bytes(reason))
        job?.cancel()
        _state.value = ConnectionState.Disconnected
    }

    private sealed interface SessionOutcome {
        data object CleanStop : SessionOutcome
        data class PermanentError(val code: String, val message: String, val revoked: Boolean = false) : SessionOutcome
        data class TransientFailure(
            val code: String,
            val message: String,
            val wasAuthTimeout: Boolean = false,
            val hadAuthenticated: Boolean = false,
        ) : SessionOutcome
    }

    private suspend fun runSingleSession(endpoint: NexusEndpoint, fingerprintHex: String): SessionOutcome {
        val token = tokenProvider()
        if (token.isNullOrEmpty()) {
            return SessionOutcome.PermanentError(
                DeviceErrorCodes.UNAUTHENTICATED,
                "Missing stored device credential. Please pair again.",
            )
        }

        _state.value = ConnectionState.Connecting(endpoint)
        val client = try {
            clientFactory(fingerprintHex)
        } catch (e: IllegalArgumentException) {
            return SessionOutcome.PermanentError(DeviceErrorCodes.INVALID_MESSAGE, e.message ?: "Invalid TLS pin.")
        }

        val challengeDeferred = CompletableDeferred<Result<com.nexus.companion.core.protocol.AuthChallengeMessage>>()
        val authOkDeferred = CompletableDeferred<Result<com.nexus.companion.core.protocol.AuthOkMessage>>()
        val closedDeferred = CompletableDeferred<SessionOutcome>()
        var authenticated = false
        var expectedSessionId: String? = null

        val url = "wss://${formatHostForUrl(endpoint.host)}:${endpoint.port}/ws"
        val request = Request.Builder().url(url).build()

        val ws = client.newWebSocket(
            request,
            object : WebSocketListener() {
                override fun onOpen(webSocket: WebSocket, response: Response) {
                    _state.value = ConnectionState.Authenticating(endpoint)
                }

                override fun onMessage(webSocket: WebSocket, text: String) {
                    if (text.toByteArray(Charsets.UTF_8).size > ProtocolConstants.MAX_ENVELOPE_BYTES) {
                        webSocket.close(DeviceCloseCodes.MESSAGE_TOO_LARGE, "message_too_large")
                        closedDeferred.complete(
                            SessionOutcome.PermanentError(
                                DeviceErrorCodes.MESSAGE_TOO_LARGE,
                                "Server sent an oversized message.",
                            ),
                        )
                        return
                    }
                    if (!challengeDeferred.isCompleted) {
                        when (val parsed = NexusAuthCodec.parseAuthChallenge(text)) {
                            is ParseResult.Err -> {
                                webSocket.close(DeviceCloseCodes.BAD_AUTH, "bad_challenge")
                                challengeDeferred.complete(Result.failure(IllegalStateException(parsed.error.message)))
                            }
                            is ParseResult.Ok -> {
                                expectedSessionId = parsed.value.sessionId
                                challengeDeferred.complete(Result.success(parsed.value))
                            }
                        }
                        return
                    }
                    if (!authOkDeferred.isCompleted) {
                        when (val parsed = NexusAuthCodec.parseAuthOk(text)) {
                            is ParseResult.Err -> {
                                webSocket.close(DeviceCloseCodes.BAD_AUTH, "bad_auth_ok")
                                authOkDeferred.complete(Result.failure(IllegalStateException(parsed.error.message)))
                            }
                            is ParseResult.Ok -> {
                                val okMsg = parsed.value
                                if (okMsg.sessionId != expectedSessionId || okMsg.deviceId != deviceId) {
                                    webSocket.close(DeviceCloseCodes.BAD_AUTH, "auth_mismatch")
                                    authOkDeferred.complete(
                                        Result.failure(IllegalStateException("auth_ok sessionId or deviceId mismatch.")),
                                    )
                                } else {
                                    authOkDeferred.complete(Result.success(okMsg))
                                }
                            }
                        }
                        return
                    }
                    when (val env = NexusProtocolJson.parse(text)) {
                        is ParseResult.Ok -> _incomingEnvelopes.tryEmit(env.value)
                        is ParseResult.Err -> {
                            // Ignore malformed post-auth envelope safely without crashing the connection loop.
                        }
                    }
                }

                override fun onMessage(webSocket: WebSocket, bytes: ByteString) {
                    webSocket.close(DeviceCloseCodes.TEXT_ONLY, "text_only")
                    closedDeferred.complete(
                        SessionOutcome.PermanentError(DeviceErrorCodes.INVALID_MESSAGE, "Binary frames are rejected."),
                    )
                }

                override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                    val replyCode = if (code in 1000..4999 && code !in RESERVED_CLOSE_CODES) code else DeviceCloseCodes.NORMAL
                    webSocket.close(replyCode, truncateUtf8Bytes(reason))
                    completeClose(code, reason)
                }

                override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                    completeClose(code, reason)
                }

                private fun completeClose(code: Int, reason: String) {
                    val outcome = mapCloseToOutcome(code, reason, authenticated)
                    if (!challengeDeferred.isCompleted) {
                        challengeDeferred.complete(Result.failure(IllegalStateException(reason.ifBlank { "closed:$code" })))
                    }
                    if (!authOkDeferred.isCompleted) {
                        authOkDeferred.complete(Result.failure(IllegalStateException(reason.ifBlank { "closed:$code" })))
                    }
                    closedDeferred.complete(outcome)
                }

                override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                    val msg = t.message ?: "WebSocket connection failed."
                    val isTlsPinFailure = t is javax.net.ssl.SSLHandshakeException ||
                        t is javax.net.ssl.SSLPeerUnverifiedException
                    val outcome = if (isTlsPinFailure) {
                        SessionOutcome.PermanentError(
                            DeviceErrorCodes.UNAUTHENTICATED,
                            "TLS certificate pinning verification failed.",
                        )
                    } else {
                        SessionOutcome.TransientFailure(
                            code = DeviceErrorCodes.DEVICE_OFFLINE,
                            message = msg,
                            hadAuthenticated = authenticated,
                        )
                    }
                    if (!challengeDeferred.isCompleted) challengeDeferred.complete(Result.failure(t))
                    if (!authOkDeferred.isCompleted) authOkDeferred.complete(Result.failure(t))
                    closedDeferred.complete(outcome)
                }
            },
        )
        activeSocket = ws

        return try {
            val challengeRes = withTimeoutOrNull(authTimeoutMs) { challengeDeferred.await() }
                ?: run {
                    ws.close(DeviceCloseCodes.AUTH_TIMEOUT, "auth_timeout")
                    return SessionOutcome.TransientFailure(
                        DeviceErrorCodes.UNAUTHENTICATED,
                        "Timed out waiting for auth_challenge.",
                        wasAuthTimeout = true,
                    )
                }
            val challenge = challengeRes.getOrElse { err ->
                if (closedDeferred.isCompleted) return closedDeferred.await()
                return SessionOutcome.PermanentError(DeviceErrorCodes.UNAUTHENTICATED, err.message ?: "Invalid challenge.")
            }

            val authResp = AuthResponseMessage(
                deviceId = deviceId,
                nonce = challenge.nonce,
                deviceToken = token,
            )
            val encodedAuth = when (val res = NexusAuthCodec.encodeAuthResponse(authResp)) {
                is ParseResult.Err -> {
                    ws.close(DeviceCloseCodes.BAD_AUTH, "invalid_auth_response")
                    return SessionOutcome.PermanentError(res.error.code, res.error.message)
                }
                is ParseResult.Ok -> res.value
            }
            if (!ws.send(encodedAuth)) {
                return SessionOutcome.TransientFailure(DeviceErrorCodes.DEVICE_OFFLINE, "Failed to send auth_response.")
            }

            val authOkRes = withTimeoutOrNull(authTimeoutMs) { authOkDeferred.await() }
                ?: run {
                    ws.close(DeviceCloseCodes.AUTH_TIMEOUT, "auth_timeout")
                    return SessionOutcome.TransientFailure(
                        DeviceErrorCodes.UNAUTHENTICATED,
                        "Timed out waiting for auth_ok.",
                        wasAuthTimeout = true,
                    )
                }
            val authOk = authOkRes.getOrElse { err ->
                if (closedDeferred.isCompleted) return closedDeferred.await()
                return SessionOutcome.PermanentError(DeviceErrorCodes.UNAUTHENTICATED, err.message ?: "Authentication failed.")
            }

            authenticated = true
            activeSessionId = authOk.sessionId
            _state.value = ConnectionState.Connected(
                endpoint = endpoint,
                sessionId = authOk.sessionId,
                connectedAtMs = nowMs(),
            )
            startHeartbeatLoop(ws, authOk.sessionId)
            closedDeferred.await()
        } catch (e: CancellationException) {
            ws.close(DeviceCloseCodes.NORMAL, "cancelled")
            SessionOutcome.CleanStop
        } finally {
            heartbeatJob?.cancel()
            heartbeatJob = null
            if (activeSocket === ws) activeSocket = null
            activeSessionId = null
        }
    }

    private fun startHeartbeatLoop(ws: WebSocket, sessionId: String) {
        heartbeatJob?.cancel()
        heartbeatJob = scope.launch {
            while (isActive && activeSocket === ws) {
                delay(heartbeatIntervalMs)
                if (activeSocket !== ws) break
                val hb = HeartbeatEnvelope(
                    sessionId = sessionId,
                    ts = nowMs(),
                    deviceId = deviceId,
                    status = "online",
                )
                val encoded = NexusProtocolJson.encode(hb)
                if (encoded is ParseResult.Ok) {
                    ws.send(encoded.value)
                }
            }
        }
    }

    private fun mapCloseToOutcome(code: Int, reason: String, hadAuthenticated: Boolean): SessionOutcome {
        if (manualDisconnect) return SessionOutcome.CleanStop
        return when (code) {
            DeviceCloseCodes.REVOKED -> SessionOutcome.PermanentError(
                DeviceErrorCodes.DEVICE_REVOKED,
                "Device was revoked by the Nexus desktop.",
                revoked = true,
            )
            DeviceCloseCodes.BAD_AUTH -> SessionOutcome.PermanentError(
                DeviceErrorCodes.UNAUTHENTICATED,
                "Authentication rejected. Please re-pair this device.",
            )
            DeviceCloseCodes.SUPERSEDED -> SessionOutcome.PermanentError(
                DeviceErrorCodes.DEVICE_OFFLINE,
                "Connection superseded by another session.",
            )
            DeviceCloseCodes.TEXT_ONLY, DeviceCloseCodes.MESSAGE_TOO_LARGE -> SessionOutcome.PermanentError(
                DeviceErrorCodes.INVALID_MESSAGE,
                reason.ifBlank { "Protocol error ($code)." },
            )
            DeviceCloseCodes.AUTH_TIMEOUT -> SessionOutcome.TransientFailure(
                DeviceErrorCodes.UNAUTHENTICATED,
                "Authentication timed out.",
                wasAuthTimeout = true,
            )
            DeviceCloseCodes.NORMAL -> SessionOutcome.CleanStop
            else -> SessionOutcome.TransientFailure(
                DeviceErrorCodes.DEVICE_OFFLINE,
                reason.ifBlank { "Connection closed ($code)." },
                hadAuthenticated = hadAuthenticated,
            )
        }
    }

    internal companion object {
        const val DEFAULT_AUTH_TIMEOUT_MS = 5_000L
        const val MAX_CLOSE_REASON_BYTES = 123
        val RESERVED_CLOSE_CODES: Set<Int> = setOf(1004, 1005, 1006, 1015)

        /** Truncates [value] to at most [maxBytes] UTF-8 bytes without splitting code points or surrogate pairs. */
        internal fun truncateUtf8Bytes(value: String, maxBytes: Int = MAX_CLOSE_REASON_BYTES): String {
            if (maxBytes <= 0 || value.isEmpty()) return ""
            val out = StringBuilder()
            var usedBytes = 0
            var index = 0
            while (index < value.length) {
                val ch = value[index]
                val cp = if (Character.isHighSurrogate(ch) && index + 1 < value.length && Character.isLowSurrogate(value[index + 1])) {
                    Character.toCodePoint(ch, value[index + 1])
                } else if (Character.isSurrogate(ch)) {
                    // Replace lone surrogate with U+FFFD (3 UTF-8 bytes) to keep output valid UTF-8.
                    0xFFFD
                } else {
                    ch.code
                }
                val cpBytes = when {
                    cp <= 0x7F -> 1
                    cp <= 0x7FF -> 2
                    cp <= 0xFFFF -> 3
                    else -> 4
                }
                if (usedBytes + cpBytes > maxBytes) break
                if (cp == 0xFFFD && Character.isSurrogate(ch)) {
                    out.append('\uFFFD')
                    index += 1
                } else {
                    out.appendCodePoint(cp)
                    index += Character.charCount(cp)
                }
                usedBytes += cpBytes
            }
            return out.toString()
        }

        fun formatHostForUrl(host: String): String {
            val trimmed = host.trim()
            return if (trimmed.contains(':') && !trimmed.startsWith("[")) "[$trimmed]" else trimmed
        }
    }
}
