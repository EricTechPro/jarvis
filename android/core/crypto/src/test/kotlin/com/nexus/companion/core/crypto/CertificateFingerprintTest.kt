package com.nexus.companion.core.crypto

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CertificateFingerprintTest {
    @Test
    fun computesKnownSha256HexVector() {
        val emptyHash = CertificateFingerprint.sha256Hex(ByteArray(0))
        assertEquals(
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
            emptyHash,
        )
    }

    @Test
    fun normalizesColonSeparatedAndPrefixedFingerprints() {
        val raw = "SHA256:E3:B0:C4:42:98:FC:1C:14:9A:FB:F4:C8:99:6F:B9:24:27:AE:41:E4:64:9B:93:4C:A4:95:99:1B:78:52:B8:55"
        assertEquals(
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
            CertificateFingerprint.normalizeHex(raw),
        )
        assertNull(CertificateFingerprint.normalizeHex("not-hex"))
        assertNull(CertificateFingerprint.normalizeHex("abcd"))
    }

    @Test
    fun matchesExpectedFingerprintConstantTime() {
        val bytes = "nexus-cert".toByteArray(Charsets.UTF_8)
        val fp = CertificateFingerprint.sha256Hex(bytes)
        assertTrue(CertificateFingerprint.matches(fp.uppercase(), bytes))
        assertFalse(CertificateFingerprint.matches("0".repeat(64), bytes))
        assertFalse(CertificateFingerprint.matches("invalid", bytes))
    }
}
