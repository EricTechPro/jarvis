package com.nexus.companion.core.network

import com.nexus.companion.core.crypto.CertificateFingerprint
import com.nexus.companion.core.protocol.DeviceEnvelope
import com.nexus.companion.core.protocol.ParseResult
import kotlinx.coroutines.flow.StateFlow
import okhttp3.OkHttpClient
import java.util.concurrent.TimeUnit

/** Host endpoint descriptor using the confirmed default LAN port (48731). */
data class NexusEndpoint(
    val host: String,
    val port: Int = DEFAULT_PORT,
    val hostCertFingerprint: String? = null,
) {
    fun isValid(): Boolean {
        val h = host.trim()
        if (h.isEmpty() || h.any { it.isWhitespace() || it == '/' || it == '?' || it == '#' }) return false
        if (port !in 1..65535) return false
        if (hostCertFingerprint != null && CertificateFingerprint.normalizeHex(hostCertFingerprint) == null) return false
        return true
    }

    companion object {
        const val DEFAULT_PORT = 48731
    }
}

sealed interface ConnectionState {
    data object Disconnected : ConnectionState
    data class Connecting(val endpoint: NexusEndpoint) : ConnectionState
    data class Authenticating(val endpoint: NexusEndpoint) : ConnectionState
    data class Connected(
        val endpoint: NexusEndpoint,
        val sessionId: String,
        val connectedAtMs: Long,
    ) : ConnectionState
    data class Reconnecting(
        val attempt: Int,
        val nextDelayMs: Long,
        val reason: String? = null,
    ) : ConnectionState
    data class Error(
        val code: String,
        val message: String,
    ) : ConnectionState
}

/** Verifies pinned host certificate SHA-256 fingerprints during future WSS handshakes (D4.11). */
fun interface CertPinVerifier {
    fun verify(expectedFingerprintHex: String, peerCertDer: ByteArray): Boolean

    companion object {
        val Sha256: CertPinVerifier = CertPinVerifier { expected, peerDer ->
            CertificateFingerprint.matches(expected, peerDer)
        }
    }
}

/** Bounded exponential backoff schedule for reconnect attempts. */
object ReconnectPolicy {
    val BACKOFF_DELAYS_MS: List<Long> = listOf(1_000L, 2_000L, 5_000L, 15_000L, 30_000L)

    fun delayMsForAttempt(attempt: Int): Long {
        if (attempt <= 1) return BACKOFF_DELAYS_MS.first()
        val index = (attempt - 1).coerceAtMost(BACKOFF_DELAYS_MS.lastIndex)
        return BACKOFF_DELAYS_MS[index]
    }
}

object HeartbeatPolicy {
    const val INTERVAL_MS = 25_000L
    const val TIMEOUT_MS = 10_000L

    fun isTimedOut(
        lastSeenMs: Long,
        nowMs: Long,
        maxSilenceMs: Long = INTERVAL_MS + TIMEOUT_MS,
    ): Boolean = nowMs - lastSeenMs > maxSilenceMs
}

/** Transport contract implemented by the pinned WSS client in D4.11. */
interface DeviceTransport {
    val state: StateFlow<ConnectionState>
    suspend fun connect(endpoint: NexusEndpoint)
    suspend fun send(envelope: DeviceEnvelope): ParseResult<Unit>
    suspend fun disconnect(reason: String = "client_close")
}

/**
 * Creates a conservative OkHttpClient baseline without disabling TLS verification.
 * Certificate pinning and custom LAN pairing handshake will be layered on in D4.11.
 */
object OkHttpClientFactory {
    fun createFoundationClient(): OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .writeTimeout(10, TimeUnit.SECONDS)
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .pingInterval(HeartbeatPolicy.INTERVAL_MS, TimeUnit.MILLISECONDS)
        .retryOnConnectionFailure(false)
        .build()
}
