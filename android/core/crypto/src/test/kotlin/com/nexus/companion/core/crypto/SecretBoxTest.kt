package com.nexus.companion.core.crypto

import java.security.KeyPairGenerator
import java.security.spec.ECGenParameterSpec
import java.util.Base64
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Pure JVM unit tests for [PublicKeyPemEncoder], [SealedPayload], and [JvmAesGcmSecretCipher].
 * NOTE: These JVM tests do NOT exercise AndroidKeyStore hardware/OS storage; AndroidKeyStore
 * behavior must be verified separately with Android instrumentation tests on a device/emulator.
 */
class SecretBoxTest {
    @Test
    fun encryptsAndDecryptsRoundTripWithUniqueIvs() {
        val cipher = JvmAesGcmSecretCipher(JvmAesGcmSecretCipher.generateTestKey())
        val plain = "fake_device_token_for_unit_test_123456".toByteArray(Charsets.UTF_8)

        val first = cipher.encrypt(plain)
        val second = cipher.encrypt(plain)

        assertEquals(SealedPayload.CURRENT_VERSION, first.version)
        assertNotEquals(first.ivBase64, second.ivBase64)
        assertNotEquals(first.ciphertextBase64, second.ciphertextBase64)
        assertArrayEquals(plain, cipher.decrypt(first))
        assertArrayEquals(plain, cipher.decrypt(second))

        val compact = first.encodeCompact()
        val decoded = SealedPayload.decodeCompact(compact)
        assertArrayEquals(plain, cipher.decrypt(decoded))
    }

    @Test(expected = SecretBoxIntegrityException::class)
    fun rejectsTamperedCiphertext() {
        val cipher = JvmAesGcmSecretCipher(JvmAesGcmSecretCipher.generateTestKey())
        val sealed = cipher.encrypt("fake_device_token_for_tamper_test_123".toByteArray(Charsets.UTF_8))
        val bytes = Base64.getDecoder().decode(sealed.ciphertextBase64)
        bytes[0] = (bytes[0].toInt() xor 0xFF).toByte()
        val tampered = sealed.copy(ciphertextBase64 = Base64.getEncoder().encodeToString(bytes))
        cipher.decrypt(tampered)
    }

    @Test(expected = SecretBoxIntegrityException::class)
    fun rejectsDecryptWithWrongKey() {
        val enc = JvmAesGcmSecretCipher(JvmAesGcmSecretCipher.generateTestKey())
        val dec = JvmAesGcmSecretCipher(JvmAesGcmSecretCipher.generateTestKey())
        val sealed = enc.encrypt("fake_device_token_for_wrong_key_123".toByteArray(Charsets.UTF_8))
        dec.decrypt(sealed)
    }

    @Test
    fun rejectsMalformedAndInvalidPayloads() {
        val cases = listOf(
            "",
            "v2:AAAA:BBBB",
            "v1:bad",
            "v1:!!!:!!!",
            "v1:${Base64.getEncoder().encodeToString(ByteArray(8))}:${Base64.getEncoder().encodeToString(ByteArray(24))}",
            "v1:${Base64.getEncoder().encodeToString(ByteArray(12))}:${Base64.getEncoder().encodeToString(ByteArray(4))}",
        )
        for (bad in cases) {
            val threw = try {
                SealedPayload.decodeCompact(bad)
                false
            } catch (_: IllegalArgumentException) {
                true
            }
            assertTrue("Expected rejection for malformed payload: $bad", threw)
        }
    }

    @Test
    fun encodesEcSpkiPublicKeyAsValidPemWithoutPrivateKey() {
        val kp = KeyPairGenerator.getInstance("EC").apply {
            initialize(ECGenParameterSpec("secp256r1"))
        }.generateKeyPair()
        val pem = PublicKeyPemEncoder.encodeSpkiDerToPem(kp.public.encoded)
        assertTrue(pem.startsWith("-----BEGIN PUBLIC KEY-----\n"))
        assertTrue(pem.endsWith("-----END PUBLIC KEY-----\n"))
        assertFalse(pem.contains("PRIVATE KEY", ignoreCase = true))
        val bodyLines = pem.lineSequence().filter { it.isNotBlank() && !it.startsWith("-----") }.toList()
        assertTrue(bodyLines.all { it.length <= 64 })
    }
}
