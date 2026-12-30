package com.nexus.companion.core.network

import com.nexus.companion.core.crypto.CertificateFingerprint
import java.security.cert.CertificateException
import okhttp3.Request
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.tls.HandshakeCertificates
import okhttp3.tls.HeldCertificate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class PinnedTlsTest {
    private fun generateLocalCert(): HeldCertificate = HeldCertificate.Builder()
        .addSubjectAlternativeName("localhost")
        .addSubjectAlternativeName("127.0.0.1")
        .commonName("Nexus Test Host")
        .build()

    @Test
    fun acceptsMatchingPinAndRejectsMismatchEmptyChainAndMalformedPin() {
        val held = generateLocalCert()
        val fp = CertificateFingerprint.sha256Hex(held.certificate.encoded)
        val tm = PinnedCertificateTrustManager(fp)

        // Matching leaf certificate passes.
        tm.checkServerTrusted(arrayOf(held.certificate), "ECDHE_ECDSA")

        // Mismatched certificate fails.
        val other = generateLocalCert()
        val mismatchFailed = try {
            tm.checkServerTrusted(arrayOf(other.certificate), "ECDHE_ECDSA")
            false
        } catch (_: CertificateException) {
            true
        }
        assertTrue(mismatchFailed)

        // Empty chain fails.
        val emptyFailed = try {
            tm.checkServerTrusted(emptyArray(), "ECDHE_ECDSA")
            false
        } catch (_: CertificateException) {
            true
        }
        assertTrue(emptyFailed)

        // Malformed pin fails constructor.
        val malformedFailed = try {
            PinnedCertificateTrustManager("not-a-sha256-pin")
            false
        } catch (_: IllegalArgumentException) {
            true
        }
        assertTrue(malformedFailed)
    }

    @Test
    fun pinnedHttpsRequestSucceedsOnMatchAndFailsOnPinMismatch() {
        val serverCert = generateLocalCert()
        val serverTls = HandshakeCertificates.Builder().heldCertificate(serverCert).build()
        val serverFp = CertificateFingerprint.sha256Hex(serverCert.certificate.encoded)
        val wrongFp = CertificateFingerprint.sha256Hex(generateLocalCert().certificate.encoded)

        val server = MockWebServer()
        server.useHttps(serverTls.sslSocketFactory(), false)
        server.enqueue(MockResponse().setResponseCode(200).setBody("ok"))
        server.start()
        try {
            val okClient = PinnedTls.createPinnedClient(serverFp)
            okClient.newCall(Request.Builder().url(server.url("/health")).build()).execute().use { resp ->
                assertEquals(200, resp.code)
                assertEquals("ok", resp.body?.string())
            }

            val badClient = PinnedTls.createPinnedClient(wrongFp)
            val failed = try {
                badClient.newCall(Request.Builder().url(server.url("/health")).build()).execute().close()
                false
            } catch (_: javax.net.ssl.SSLHandshakeException) {
                true
            }
            assertTrue(failed)
        } finally {
            server.shutdown()
        }
    }
}
