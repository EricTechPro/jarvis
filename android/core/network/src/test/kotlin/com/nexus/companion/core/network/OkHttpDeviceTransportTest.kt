package com.nexus.companion.core.network

import com.nexus.companion.core.crypto.CertificateFingerprint
import com.nexus.companion.core.protocol.CapabilityIds
import com.nexus.companion.core.protocol.CancelEnvelope
import com.nexus.companion.core.protocol.CommandEnvelope
import com.nexus.companion.core.protocol.DeviceCloseCodes
import com.nexus.companion.core.protocol.DeviceErrorCodes
import com.nexus.companion.core.protocol.PairingRequest
import com.nexus.companion.core.protocol.ParseResult
import com.nexus.companion.core.protocol.ProtocolConstants
import com.nexus.companion.core.protocol.ResponseEnvelope
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.tls.HandshakeCertificates
import okhttp3.tls.HeldCertificate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class OkHttpDeviceTransportTest {
    /** Mock-server listener that safely acknowledges client-initiated close handshakes once. */
    private open class ClosingAckWebSocketListener : WebSocketListener() {
        private val closeReplySent = AtomicBoolean(false)

        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
            if (!closeReplySent.compareAndSet(false, true)) return
            val replyCode = if (code in 1000..4999 && code !in OkHttpDeviceTransport.RESERVED_CLOSE_CODES) {
                code
            } else {
                DeviceCloseCodes.NORMAL
            }
            webSocket.close(replyCode, OkHttpDeviceTransport.truncateUtf8Bytes(reason))
        }
    }

    private fun createTlsServer(): Pair<MockWebServer, String> {
        val held = HeldCertificate.Builder()
            .addSubjectAlternativeName("localhost")
            .addSubjectAlternativeName("127.0.0.1")
            .commonName("Nexus Mock Host")
            .build()
        val tls = HandshakeCertificates.Builder().heldCertificate(held).build()
        val fp = CertificateFingerprint.sha256Hex(held.certificate.encoded)
        val server = MockWebServer()
        server.useHttps(tls.sslSocketFactory(), false)
        server.start()
        return server to fp
    }

    @Test
    fun pairingClientChecksHealthPinAndPairsSuccessfully() = runBlocking {
        val (server, fp) = createTlsServer()
        try {
            val healthJson = """{"ok":true,"protocolVersion":1,"hostId":"nexus-test01","certFingerprint":"$fp"}"""
            val pairJson = """{"ok":true,"deviceId":"phone-001","hostId":"nexus-test01","certFingerprint":"$fp","deviceToken":"tok_abcdefghijklmnop_12345"}"""
            server.enqueue(MockResponse().setResponseCode(200).setBody(healthJson))
            server.enqueue(MockResponse().setResponseCode(200).setBody(pairJson))

            val client = PairingClient()
            val endpoint = NexusEndpoint(host = "localhost", port = server.port, hostCertFingerprint = fp)
            val res = client.pair(
                endpoint,
                PairingRequest(
                    code = "123456",
                    displayName = "Galaxy A14",
                    kind = "android_phone",
                    capabilities = listOf(CapabilityIds.DEVICE_STATUS, CapabilityIds.APP_OPEN),
                ),
            )
            assertTrue(res is PairingResult.Ok)
            assertEquals("phone-001", (res as PairingResult.Ok).value.deviceId)
            assertEquals("/health", server.takeRequest().path)
            val pairReq = server.takeRequest()
            assertEquals("/pair", pairReq.path)
            assertTrue(pairReq.body.readUtf8().contains(""""code":"123456""""))

            // Pin mismatch must fail BEFORE sending /pair credentials.
            val badEndpoint = NexusEndpoint(host = "localhost", port = server.port, hostCertFingerprint = "0".repeat(64))
            val mismatch = client.pair(
                badEndpoint,
                PairingRequest(code = "123456", displayName = "Galaxy A14", kind = "android_phone"),
            )
            assertTrue(mismatch is PairingResult.Err)
            assertEquals(DeviceErrorCodes.UNAUTHENTICATED, (mismatch as PairingResult.Err).code)
            assertEquals(2, server.requestCount)
        } finally {
            server.shutdown()
        }
    }

    @Test
    fun authenticatesHeartbeatsRoundTripsCommandCancelAndRejectsOversized() = runBlocking {
        val (server, fp) = createTlsServer()
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        val receivedAuth = CompletableDeferred<String>()
        val receivedHeartbeat = CompletableDeferred<String>()
        val receivedResponse = CompletableDeferred<String>()
        val sessionId = "session_1234567890"
        val nonce = "nonce_abcdefghijklmnop"

        server.enqueue(
            MockResponse().withWebSocketUpgrade(object : ClosingAckWebSocketListener() {
                override fun onOpen(webSocket: WebSocket, response: Response) {
                    webSocket.send(
                        """{"v":1,"type":"auth_challenge","sessionId":"$sessionId","nonce":"$nonce","hostId":"nexus-test01","ts":1798500000000}""",
                    )
                }

                override fun onMessage(webSocket: WebSocket, text: String) {
                    when {
                        text.contains(""""type":"auth_response"""") -> {
                            receivedAuth.complete(text)
                            webSocket.send(
                                """{"v":1,"type":"auth_ok","sessionId":"$sessionId","deviceId":"phone-001","ts":1798500000001}""",
                            )
                            webSocket.send(
                                """{"v":1,"type":"command","cmdId":"cmd-00000001","sessionId":"$sessionId","ts":1798500000002,"seq":1,"targetDeviceId":"phone-001","capability":"device.status","params":{}}""",
                            )
                            webSocket.send(
                                """{"v":1,"type":"cancel","cmdId":"cmd-00000001","sessionId":"$sessionId","ts":1798500000003}""",
                            )
                        }
                        text.contains(""""type":"heartbeat"""") -> receivedHeartbeat.complete(text)
                        text.contains(""""type":"response"""") -> receivedResponse.complete(text)
                    }
                }
            }),
        )

        val transport = OkHttpDeviceTransport(
            deviceId = "phone-001",
            tokenProvider = { "tok_abcdefghijklmnop_12345" },
            autoReconnect = false,
            heartbeatIntervalMs = 200L,
            scope = scope,
        )
        try {
            val receivedEnvs = mutableListOf<com.nexus.companion.core.protocol.DeviceEnvelope>()
            val collector = launch(start = CoroutineStart.UNDISPATCHED) {
                transport.incomingEnvelopes.collect { receivedEnvs.add(it) }
            }
            transport.connect(NexusEndpoint(host = "localhost", port = server.port, hostCertFingerprint = fp))

            withTimeout(5_000L) {
                transport.state.first { it is ConnectionState.Connected }
            }
            assertTrue(receivedAuth.await().contains(""""nonce":"$nonce""""))
            assertTrue(receivedHeartbeat.await().contains(""""deviceId":"phone-001""""))

            withTimeout(5_000L) {
                while (receivedEnvs.size < 2) kotlinx.coroutines.delay(25L)
            }
            assertTrue(receivedEnvs[0] is CommandEnvelope)
            assertTrue(receivedEnvs[1] is CancelEnvelope)

            val respSend = transport.send(
                ResponseEnvelope(
                    cmdId = "cmd-00000001",
                    sessionId = sessionId,
                    ts = 1_798_500_000_004L,
                    deviceId = "phone-001",
                    ok = true,
                    status = "done",
                    message = "ok",
                ),
            )
            assertTrue(respSend is ParseResult.Ok)
            assertTrue(receivedResponse.await().contains(""""cmdId":"cmd-00000001""""))

            val tooBig = transport.send(
                ResponseEnvelope(
                    cmdId = "cmd-00000002",
                    sessionId = sessionId,
                    ts = 1_798_500_000_005L,
                    deviceId = "phone-001",
                    ok = true,
                    status = "done",
                    message = "ok",
                    data = buildJsonObject { put("blob", "a".repeat(ProtocolConstants.MAX_ENVELOPE_BYTES + 1)) },
                ),
            )
            assertTrue(tooBig is ParseResult.Err)
            assertEquals(DeviceErrorCodes.MESSAGE_TOO_LARGE, (tooBig as ParseResult.Err).error.code)
            collector.cancel()
        } finally {
            transport.disconnect()
            scope.cancel()
            server.shutdown()
        }
    }

    @Test
    fun revokedClose4003StopsWithoutRetry() = runBlocking {
        val (server, fp) = createTlsServer()
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        var revokedCalled = false
        server.enqueue(
            MockResponse().withWebSocketUpgrade(object : WebSocketListener() {
                override fun onOpen(webSocket: WebSocket, response: Response) {
                    webSocket.close(DeviceCloseCodes.REVOKED, "revoked")
                }
            }),
        )
        val transport = OkHttpDeviceTransport(
            deviceId = "phone-001",
            tokenProvider = { "tok_abcdefghijklmnop_12345" },
            autoReconnect = true,
            onRevoked = { revokedCalled = true },
            scope = scope,
        )
        try {
            transport.connect(NexusEndpoint(host = "localhost", port = server.port, hostCertFingerprint = fp))
            val state = withTimeout(5_000L) {
                transport.state.first { it is ConnectionState.Error }
            } as ConnectionState.Error
            assertEquals(DeviceErrorCodes.DEVICE_REVOKED, state.code)
            assertTrue(revokedCalled)
            assertEquals(1, server.requestCount)
        } finally {
            transport.disconnect()
            scope.cancel()
            server.shutdown()
        }
    }

    @Test
    fun badNonceClosesWithPermanentError() = runBlocking {
        val (server, fp) = createTlsServer()
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        server.enqueue(
            MockResponse().withWebSocketUpgrade(object : ClosingAckWebSocketListener() {
                override fun onOpen(webSocket: WebSocket, response: Response) {
                    webSocket.send(
                        """{"v":1,"type":"auth_challenge","sessionId":"session_1234567890","nonce":"bad","hostId":"nexus-1","ts":1}""",
                    )
                }
            }),
        )
        val transport = OkHttpDeviceTransport(
            deviceId = "phone-001",
            tokenProvider = { "tok_abcdefghijklmnop_12345" },
            autoReconnect = true,
            scope = scope,
        )
        try {
            transport.connect(NexusEndpoint(host = "localhost", port = server.port, hostCertFingerprint = fp))
            val state = withTimeout(5_000L) {
                transport.state.first { it is ConnectionState.Error }
            } as ConnectionState.Error
            assertEquals(DeviceErrorCodes.UNAUTHENTICATED, state.code)
            assertEquals(1, server.requestCount)
        } finally {
            transport.disconnect()
            scope.cancel()
            server.shutdown()
        }
    }

    @Test
    fun authTimeoutHitsBoundedRetryCap() = runBlocking {
        val (server, fp) = createTlsServer()
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        repeat(2) {
            server.enqueue(MockResponse().withWebSocketUpgrade(ClosingAckWebSocketListener()))
        }
        val transport = OkHttpDeviceTransport(
            deviceId = "phone-001",
            tokenProvider = { "tok_abcdefghijklmnop_12345" },
            autoReconnect = true,
            authTimeoutMs = 200L,
            maxTransientAuthRetries = 2,
            scope = scope,
        )
        try {
            transport.connect(NexusEndpoint(host = "localhost", port = server.port, hostCertFingerprint = fp))
            val state = withTimeout(5_000L) {
                transport.state.first { it is ConnectionState.Error }
            } as ConnectionState.Error
            assertEquals(DeviceErrorCodes.UNAUTHENTICATED, state.code)
            assertFalse(transport.state.value is ConnectionState.Connected)
        } finally {
            transport.disconnect()
            scope.cancel()
            server.shutdown()
        }
    }

    @Test
    fun badAuthClose4002StopsWithoutRetry() = runBlocking {
        val (server, fp) = createTlsServer()
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        server.enqueue(
            MockResponse().withWebSocketUpgrade(object : WebSocketListener() {
                override fun onOpen(webSocket: WebSocket, response: Response) {
                    webSocket.close(DeviceCloseCodes.BAD_AUTH, "bad_auth")
                }
            }),
        )
        val transport = OkHttpDeviceTransport(
            deviceId = "phone-001",
            tokenProvider = { "tok_abcdefghijklmnop_12345" },
            autoReconnect = true,
            scope = scope,
        )
        try {
            transport.connect(NexusEndpoint(host = "localhost", port = server.port, hostCertFingerprint = fp))
            val state = withTimeout(5_000L) {
                transport.state.first { it is ConnectionState.Error }
            } as ConnectionState.Error
            assertEquals(DeviceErrorCodes.UNAUTHENTICATED, state.code)
            assertEquals(1, server.requestCount)
        } finally {
            transport.disconnect()
            scope.cancel()
            server.shutdown()
        }
    }

    @Test
    fun heartbeatTimeout4000ReconnectsWithBackoff() = runBlocking {
        val (server, fp) = createTlsServer()
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        val sessionId = "session_1234567890"
        val nonce = "nonce_abcdefghijklmnop"
        server.enqueue(
            MockResponse().withWebSocketUpgrade(object : WebSocketListener() {
                override fun onOpen(webSocket: WebSocket, response: Response) {
                    webSocket.close(DeviceCloseCodes.HEARTBEAT_TIMEOUT, "heartbeat_timeout")
                }
            }),
        )
        server.enqueue(
            MockResponse().withWebSocketUpgrade(object : ClosingAckWebSocketListener() {
                override fun onOpen(webSocket: WebSocket, response: Response) {
                    webSocket.send(
                        """{"v":1,"type":"auth_challenge","sessionId":"$sessionId","nonce":"$nonce","hostId":"nexus-test01","ts":1798500000000}""",
                    )
                }

                override fun onMessage(webSocket: WebSocket, text: String) {
                    if (text.contains(""""type":"auth_response"""")) {
                        webSocket.send(
                            """{"v":1,"type":"auth_ok","sessionId":"$sessionId","deviceId":"phone-001","ts":1798500000001}""",
                        )
                    }
                }
            }),
        )
        val transport = OkHttpDeviceTransport(
            deviceId = "phone-001",
            tokenProvider = { "tok_abcdefghijklmnop_12345" },
            autoReconnect = true,
            scope = scope,
        )
        try {
            transport.connect(NexusEndpoint(host = "localhost", port = server.port, hostCertFingerprint = fp))
            val reconnecting = withTimeout(5_000L) {
                transport.state.first { it is ConnectionState.Reconnecting }
            } as ConnectionState.Reconnecting
            assertEquals(1, reconnecting.attempt)
            assertEquals(ReconnectPolicy.delayMsForAttempt(1), reconnecting.nextDelayMs)
            withTimeout(5_000L) {
                transport.state.first { it is ConnectionState.Connected }
            }
            assertEquals(2, server.requestCount)
        } finally {
            transport.disconnect()
            scope.cancel()
            server.shutdown()
        }
    }

    @Test
    fun truncatesMultibyteCloseReasonsToMax123Utf8BytesSafely() {
        val threeByte = "अ".repeat(60) // 60 chars, 180 UTF-8 bytes
        val truncatedThreeByte = OkHttpDeviceTransport.truncateUtf8Bytes(threeByte)
        assertEquals(41, truncatedThreeByte.length)
        assertEquals(123, truncatedThreeByte.toByteArray(Charsets.UTF_8).size)
        assertEquals("अ".repeat(41), truncatedThreeByte)

        val mixed = "a" + "अ".repeat(50) // 1 + 150 bytes; must stop at 1 + 40*3 = 121 bytes
        val truncatedMixed = OkHttpDeviceTransport.truncateUtf8Bytes(mixed)
        assertEquals(121, truncatedMixed.toByteArray(Charsets.UTF_8).size)
        assertEquals("a" + "अ".repeat(40), truncatedMixed)

        val fourByteEmoji = "😀".repeat(40) // 80 UTF-16 chars, 160 UTF-8 bytes
        val truncatedEmoji = OkHttpDeviceTransport.truncateUtf8Bytes(fourByteEmoji)
        assertEquals(120, truncatedEmoji.toByteArray(Charsets.UTF_8).size)
        assertEquals("😀".repeat(30), truncatedEmoji)

        val loneSurrogate = "ok" + '\uD83D' + "end"
        val sanitized = OkHttpDeviceTransport.truncateUtf8Bytes(loneSurrogate)
        assertEquals("ok\uFFFDend", sanitized)
        assertTrue(sanitized.toByteArray(Charsets.UTF_8).size <= OkHttpDeviceTransport.MAX_CLOSE_REASON_BYTES)
    }
}
