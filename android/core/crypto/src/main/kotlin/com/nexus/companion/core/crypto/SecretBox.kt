package com.nexus.companion.core.crypto

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import java.security.KeyStore
import java.security.SecureRandom
import java.security.UnrecoverableKeyException
import java.util.Base64
import javax.crypto.AEADBadTagException
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Versioned authenticated-encryption payload safe for non-secret persistence (no plaintext secrets). */
data class SealedPayload(
    val version: Int,
    val ivBase64: String,
    val ciphertextBase64: String,
) {
    fun encodeCompact(): String = "v$version:$ivBase64:$ciphertextBase64"

    companion object {
        const val CURRENT_VERSION = 1
        const val GCM_IV_BYTES = 12
        const val GCM_TAG_BITS = 128
        const val GCM_TAG_BYTES = GCM_TAG_BITS / 8

        /** Strictly parses `v1:<ivBase64>:<ciphertextBase64>`, rejecting malformed or truncated inputs. */
        fun decodeCompact(encoded: String): SealedPayload {
            val parts = encoded.split(':')
            require(parts.size == 3) { "Malformed sealed payload format." }
            val version = parts[0].removePrefix("v").toIntOrNull()
            require(parts[0].startsWith("v") && version == CURRENT_VERSION) {
                "Unsupported sealed payload version."
            }
            val iv = decodeStrictBase64(parts[1], "IV")
            require(iv.size == GCM_IV_BYTES) { "Sealed payload IV must be $GCM_IV_BYTES bytes." }
            val ct = decodeStrictBase64(parts[2], "ciphertext")
            require(ct.size >= GCM_TAG_BYTES + 1) { "Sealed payload ciphertext is truncated." }
            return SealedPayload(version = CURRENT_VERSION, ivBase64 = parts[1], ciphertextBase64 = parts[2])
        }

        internal fun decodeStrictBase64(raw: String, label: String): ByteArray {
            require(raw.isNotEmpty()) { "Empty base64 $label." }
            return try {
                Base64.getDecoder().decode(raw)
            } catch (_: IllegalArgumentException) {
                throw IllegalArgumentException("Invalid base64 $label.")
            }
        }
    }
}

class SecretBoxKeyInvalidatedException(message: String, cause: Throwable? = null) : RuntimeException(message, cause)

class SecretBoxIntegrityException(message: String, cause: Throwable? = null) : RuntimeException(message, cause)

/** Pure PEM formatter matching device-protocol.mjs PublicKeyPemSchema (public keys only). */
object PublicKeyPemEncoder {
    fun encodeSpkiDerToPem(spkiDer: ByteArray): String {
        require(spkiDer.isNotEmpty()) { "SPKI DER bytes must not be empty." }
        val b64 = Base64.getEncoder().encodeToString(spkiDer)
        val wrapped = b64.chunked(64).joinToString("\n")
        return "-----BEGIN PUBLIC KEY-----\n$wrapped\n-----END PUBLIC KEY-----\n"
    }
}

/** Interface for authenticated encryption of small secrets such as the desktop-issued deviceToken. */
interface SecretCipher {
    fun encrypt(plaintext: ByteArray): SealedPayload
    fun decrypt(payload: SealedPayload): ByteArray
}

/**
 * Pure JVM AES-256-GCM cipher used for JVM unit tests and shared framing logic.
 * Production Android builds must use [AndroidKeyStoreSecretBox] so keys stay non-exportable.
 */
class JvmAesGcmSecretCipher(
    private val key: SecretKey,
    private val random: SecureRandom = SecureRandom(),
) : SecretCipher {
    override fun encrypt(plaintext: ByteArray): SealedPayload {
        require(plaintext.isNotEmpty()) { "Plaintext must not be empty." }
        val iv = ByteArray(SealedPayload.GCM_IV_BYTES)
        random.nextBytes(iv)
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, key, GCMParameterSpec(SealedPayload.GCM_TAG_BITS, iv))
        val ciphertext = cipher.doFinal(plaintext)
        return SealedPayload(
            version = SealedPayload.CURRENT_VERSION,
            ivBase64 = Base64.getEncoder().encodeToString(iv),
            ciphertextBase64 = Base64.getEncoder().encodeToString(ciphertext),
        )
    }

    override fun decrypt(payload: SealedPayload): ByteArray {
        require(payload.version == SealedPayload.CURRENT_VERSION) {
            "Unsupported sealed payload version: ${payload.version}."
        }
        val iv = SealedPayload.decodeStrictBase64(payload.ivBase64, "IV")
        require(iv.size == SealedPayload.GCM_IV_BYTES) {
            "Invalid IV length: ${iv.size}."
        }
        val ciphertext = SealedPayload.decodeStrictBase64(payload.ciphertextBase64, "ciphertext")
        require(ciphertext.size >= SealedPayload.GCM_TAG_BYTES + 1) {
            "Ciphertext too short."
        }
        return try {
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(SealedPayload.GCM_TAG_BITS, iv))
            cipher.doFinal(ciphertext)
        } catch (e: AEADBadTagException) {
            throw SecretBoxIntegrityException("Sealed secret authentication tag verification failed.", e)
        }
    }

    companion object {
        const val TRANSFORMATION = "AES/GCM/NoPadding"

        fun generateTestKey(): SecretKey = KeyGenerator.getInstance("AES").apply {
            init(256)
        }.generateKey()
    }
}

/**
 * Android Keystore-backed AES-256-GCM secret box for encrypting deviceToken at rest.
 * Keys are generated inside AndroidKeyStore, marked non-exportable, and never fall back to plaintext.
 * Requires Android runtime / instrumentation tests for end-to-end Keystore verification.
 */
class AndroidKeyStoreSecretBox(
    private val keyAlias: String = DEFAULT_KEY_ALIAS,
) : SecretCipher {
    private fun openKeyStore(): KeyStore = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }

    private fun getOrCreateKey(): SecretKey {
        val ks = openKeyStore()
        if (ks.containsAlias(keyAlias)) {
            return try {
                (ks.getKey(keyAlias, null) as? SecretKey)
                    ?: throw SecretBoxKeyInvalidatedException("Keystore entry $keyAlias is not a SecretKey.")
            } catch (e: UnrecoverableKeyException) {
                throw SecretBoxKeyInvalidatedException("Keystore key $keyAlias can no longer be recovered.", e)
            }
        }
        val spec = KeyGenParameterSpec.Builder(
            keyAlias,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .setRandomizedEncryptionRequired(true)
            .build()
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE).apply {
            init(spec)
        }.generateKey()
    }

    override fun encrypt(plaintext: ByteArray): SealedPayload {
        require(plaintext.isNotEmpty()) { "Plaintext must not be empty." }
        return try {
            val cipher = Cipher.getInstance(JvmAesGcmSecretCipher.TRANSFORMATION)
            cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey())
            val iv = cipher.iv
            require(iv.size == SealedPayload.GCM_IV_BYTES) { "Unexpected Keystore GCM IV length: ${iv.size}." }
            val ciphertext = cipher.doFinal(plaintext)
            SealedPayload(
                version = SealedPayload.CURRENT_VERSION,
                ivBase64 = Base64.getEncoder().encodeToString(iv),
                ciphertextBase64 = Base64.getEncoder().encodeToString(ciphertext),
            )
        } catch (e: KeyPermanentlyInvalidatedException) {
            throw SecretBoxKeyInvalidatedException("Keystore key $keyAlias was permanently invalidated.", e)
        }
    }

    override fun decrypt(payload: SealedPayload): ByteArray {
        require(payload.version == SealedPayload.CURRENT_VERSION) {
            "Unsupported sealed payload version: ${payload.version}."
        }
        val iv = SealedPayload.decodeStrictBase64(payload.ivBase64, "IV")
        require(iv.size == SealedPayload.GCM_IV_BYTES) { "Invalid IV length: ${iv.size}." }
        val ciphertext = SealedPayload.decodeStrictBase64(payload.ciphertextBase64, "ciphertext")
        require(ciphertext.size >= SealedPayload.GCM_TAG_BYTES + 1) { "Ciphertext too short." }
        return try {
            val cipher = Cipher.getInstance(JvmAesGcmSecretCipher.TRANSFORMATION)
            cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), GCMParameterSpec(SealedPayload.GCM_TAG_BITS, iv))
            cipher.doFinal(ciphertext)
        } catch (e: KeyPermanentlyInvalidatedException) {
            throw SecretBoxKeyInvalidatedException("Keystore key $keyAlias was permanently invalidated.", e)
        } catch (e: AEADBadTagException) {
            throw SecretBoxIntegrityException("Sealed secret authentication tag verification failed.", e)
        }
    }

    fun deleteKey() {
        val ks = openKeyStore()
        if (ks.containsAlias(keyAlias)) ks.deleteEntry(keyAlias)
    }

    companion object {
        private const val ANDROID_KEYSTORE = "AndroidKeyStore"
        const val DEFAULT_KEY_ALIAS = "nexus_companion_secret_box_aes256_v1"
    }
}
