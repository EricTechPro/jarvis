package com.nexus.companion.core.crypto

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.MessageDigest
import java.security.Signature
import java.security.spec.ECGenParameterSpec
import java.util.Base64

/** Public-only identity descriptor safe to share during pairing. */
data class PublicKeyInfo(
    val algorithm: String,
    val spkiBase64: String,
    val fingerprintSha256: String,
)

/** Local identity handle referencing an Android Keystore alias (never contains private key bytes). */
data class DeviceIdentity(
    val keyAlias: String,
    val publicKey: PublicKeyInfo,
    val createdAtMs: Long,
)

interface KeyStoreProvider {
    fun hasIdentity(keyAlias: String = DEFAULT_KEY_ALIAS): Boolean
    fun getOrCreateIdentity(keyAlias: String = DEFAULT_KEY_ALIAS): DeviceIdentity
    fun getPublicKeyInfo(keyAlias: String = DEFAULT_KEY_ALIAS): PublicKeyInfo?
    fun deleteIdentity(keyAlias: String = DEFAULT_KEY_ALIAS)

    companion object {
        const val DEFAULT_KEY_ALIAS = "nexus_companion_device_identity_v1"
    }
}

interface DeviceSigner {
    fun sign(keyAlias: String, payload: ByteArray): ByteArray
    fun verify(publicKeySpki: ByteArray, payload: ByteArray, signature: ByteArray): Boolean
}

/** Pure JVM SHA-256 certificate/key fingerprint utilities with constant-time matching. */
object CertificateFingerprint {
    private const val SHA256_HEX_LENGTH = 64
    private val HEX_REGEX = Regex("^[0-9a-f]{$SHA256_HEX_LENGTH}$")

    fun sha256Hex(derBytes: ByteArray): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(derBytes)
        return buildString(digest.size * 2) {
            for (b in digest) {
                val v = b.toInt() and 0xFF
                append(HEX_CHARS[v ushr 4])
                append(HEX_CHARS[v and 0x0F])
            }
        }
    }

    /** Normalizes colon/space/hyphen-separated hex strings into lowercase 64-char SHA-256 hex. */
    fun normalizeHex(raw: String): String? {
        val cleaned = raw
            .trim()
            .removePrefix("sha256:")
            .removePrefix("SHA256:")
            .replace(":", "")
            .replace("-", "")
            .replace(" ", "")
            .lowercase()
        return cleaned.takeIf { HEX_REGEX.matches(it) }
    }

    fun matchesHex(expectedHex: String, actualHex: String): Boolean {
        val expected = normalizeHex(expectedHex) ?: return false
        val actual = normalizeHex(actualHex) ?: return false
        return MessageDigest.isEqual(
            expected.toByteArray(Charsets.US_ASCII),
            actual.toByteArray(Charsets.US_ASCII),
        )
    }

    fun matches(expectedHex: String, actualDerBytes: ByteArray): Boolean {
        return matchesHex(expectedHex, sha256Hex(actualDerBytes))
    }

    private const val HEX_CHARS = "0123456789abcdef"
}

/**
 * Android Keystore-backed ECDSA P-256 identity provider (D4.8 foundation).
 * Private keys stay non-exportable inside Android Keystore hardware/OS storage.
 */
class AndroidKeyStoreIdentityProvider : KeyStoreProvider, DeviceSigner {
    private fun openKeyStore(): KeyStore = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }

    override fun hasIdentity(keyAlias: String): Boolean {
        return openKeyStore().containsAlias(keyAlias)
    }

    override fun getOrCreateIdentity(keyAlias: String): DeviceIdentity {
        val ks = openKeyStore()
        if (!ks.containsAlias(keyAlias)) {
            val spec = KeyGenParameterSpec.Builder(
                keyAlias,
                KeyProperties.PURPOSE_SIGN or KeyProperties.PURPOSE_VERIFY,
            )
                .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
                .setDigests(KeyProperties.DIGEST_SHA256)
                .build()
            val generator = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, ANDROID_KEYSTORE)
            generator.initialize(spec)
            generator.generateKeyPair()
        }
        val pub = checkNotNull(getPublicKeyInfo(keyAlias)) {
            "Failed to read public key for alias $keyAlias"
        }
        val createdAtMs = try {
            ks.getCreationDate(keyAlias)?.time ?: 0L
        } catch (_: Exception) {
            0L
        }
        return DeviceIdentity(
            keyAlias = keyAlias,
            publicKey = pub,
            createdAtMs = createdAtMs,
        )
    }

    override fun getPublicKeyInfo(keyAlias: String): PublicKeyInfo? {
        val cert = openKeyStore().getCertificate(keyAlias) ?: return null
        val encoded = cert.publicKey.encoded
        return PublicKeyInfo(
            algorithm = "ECDSA_P256_SHA256",
            spkiBase64 = Base64.getEncoder().encodeToString(encoded),
            fingerprintSha256 = CertificateFingerprint.sha256Hex(encoded),
        )
    }

    /** Exports ONLY the public key as SPKI PEM matching device-protocol.mjs PublicKeyPemSchema. */
    fun getPublicKeyPem(keyAlias: String = KeyStoreProvider.DEFAULT_KEY_ALIAS): String? {
        val cert = openKeyStore().getCertificate(keyAlias) ?: return null
        return PublicKeyPemEncoder.encodeSpkiDerToPem(cert.publicKey.encoded)
    }

    override fun deleteIdentity(keyAlias: String) {
        val ks = openKeyStore()
        if (ks.containsAlias(keyAlias)) {
            ks.deleteEntry(keyAlias)
        }
    }

    override fun sign(keyAlias: String, payload: ByteArray): ByteArray {
        val entry = openKeyStore().getEntry(keyAlias, null) as? KeyStore.PrivateKeyEntry
            ?: error("Missing Android Keystore identity for alias $keyAlias")
        return Signature.getInstance(SIGNATURE_ALGORITHM).run {
            initSign(entry.privateKey)
            update(payload)
            sign()
        }
    }

    override fun verify(publicKeySpki: ByteArray, payload: ByteArray, signature: ByteArray): Boolean {
        return try {
            val keyFactory = java.security.KeyFactory.getInstance("EC")
            val pubKey = keyFactory.generatePublic(java.security.spec.X509EncodedKeySpec(publicKeySpki))
            Signature.getInstance(SIGNATURE_ALGORITHM).run {
                initVerify(pubKey)
                update(payload)
                verify(signature)
            }
        } catch (_: Exception) {
            false
        }
    }

    companion object {
        private const val ANDROID_KEYSTORE = "AndroidKeyStore"
        private const val SIGNATURE_ALGORITHM = "SHA256withECDSA"
    }
}
