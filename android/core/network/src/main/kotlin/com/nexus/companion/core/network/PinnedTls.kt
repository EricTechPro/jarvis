package com.nexus.companion.core.network

import com.nexus.companion.core.crypto.CertificateFingerprint
import java.security.SecureRandom
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import java.util.concurrent.TimeUnit
import javax.net.ssl.SSLContext
import javax.net.ssl.TrustManager
import javax.net.ssl.X509TrustManager
import okhttp3.OkHttpClient

/**
 * Strict SHA-256 leaf-certificate pinning TrustManager.
 * - Rejects empty chains, malformed pins, and any fingerprint mismatch using constant-time comparison.
 * - Never trusts arbitrary certificates and never falls back to unpinned TLS.
 * - Leaves OkHttp's default strict RFC 2818 / SAN hostname verifier enabled.
 */
class PinnedCertificateTrustManager(
    expectedFingerprintHex: String,
    private val pinVerifier: CertPinVerifier = CertPinVerifier.Sha256,
) : X509TrustManager {
    private val normalizedPin: String = CertificateFingerprint.normalizeHex(expectedFingerprintHex)
        ?: throw IllegalArgumentException("Expected SHA-256 certificate fingerprint must be 64 hex characters.")

    override fun checkClientTrusted(chain: Array<out X509Certificate>?, authType: String?) {
        throw CertificateException("Client certificate trust is not supported.")
    }

    override fun checkServerTrusted(chain: Array<out X509Certificate>?, authType: String?) {
        if (chain.isNullOrEmpty()) {
            throw CertificateException("Server presented an empty certificate chain.")
        }
        val leafDer = try {
            chain[0].encoded
        } catch (e: Exception) {
            throw CertificateException("Failed to encode server leaf certificate.", e)
        }
        if (leafDer == null || leafDer.isEmpty()) {
            throw CertificateException("Server leaf certificate encoding is empty.")
        }
        if (!pinVerifier.verify(normalizedPin, leafDer)) {
            throw CertificateException("Server certificate fingerprint does not match the pinned Nexus host.")
        }
    }

    override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
}

object PinnedTls {
    /**
     * Builds an [OkHttpClient] pinned to [expectedFingerprintHex].
     * OkHttp's default strict hostname/SAN verification remains active (not overridden).
     */
    fun createPinnedClient(
        expectedFingerprintHex: String,
        pinVerifier: CertPinVerifier = CertPinVerifier.Sha256,
        connectTimeoutMs: Long = 10_000L,
        readTimeoutMs: Long = 10_000L,
        writeTimeoutMs: Long = 10_000L,
        pingIntervalMs: Long = HeartbeatPolicy.INTERVAL_MS,
    ): OkHttpClient {
        val trustManager = PinnedCertificateTrustManager(expectedFingerprintHex, pinVerifier)
        val sslContext = SSLContext.getInstance("TLS").apply {
            init(null, arrayOf<TrustManager>(trustManager), SecureRandom())
        }
        return OkHttpClient.Builder()
            .sslSocketFactory(sslContext.socketFactory, trustManager)
            .connectTimeout(connectTimeoutMs, TimeUnit.MILLISECONDS)
            .readTimeout(readTimeoutMs, TimeUnit.MILLISECONDS)
            .writeTimeout(writeTimeoutMs, TimeUnit.MILLISECONDS)
            .pingInterval(pingIntervalMs, TimeUnit.MILLISECONDS)
            .retryOnConnectionFailure(false)
            .followRedirects(false)
            .followSslRedirects(false)
            .build()
    }
}
