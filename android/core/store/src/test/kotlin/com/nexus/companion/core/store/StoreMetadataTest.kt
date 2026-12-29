package com.nexus.companion.core.store

import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import java.io.File
import java.util.Base64
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class StoreMetadataTest {
    @get:Rule
    val tempFolder = TemporaryFolder()

    private fun validSealedBlob(): String {
        val iv = Base64.getEncoder().encodeToString(ByteArray(12) { it.toByte() })
        val ct = Base64.getEncoder().encodeToString(ByteArray(32) { (it + 1).toByte() })
        return "v1:$iv:$ct"
    }

    @Test
    fun validatesFingerprintsPortsHostsAndSealedBlobs() {
        assertTrue(StoreValidation.isValidFingerprintHex("a".repeat(64)))
        assertTrue(StoreValidation.isValidFingerprintHex("A".repeat(64)))
        assertFalse(StoreValidation.isValidFingerprintHex("short"))
        assertFalse(StoreValidation.isValidFingerprintHex("g".repeat(64)))

        assertTrue(StoreValidation.isValidPort(48731))
        assertFalse(StoreValidation.isValidPort(0))
        assertFalse(StoreValidation.isValidPort(70000))

        assertTrue(StoreValidation.isValidHost("127.0.0.1"))
        assertTrue(StoreValidation.isValidHost("localhost"))
        assertFalse(StoreValidation.isValidHost("127.0.0.1/bad"))
        assertFalse(StoreValidation.isValidHost("   "))

        assertTrue(StoreValidation.isValidSealedCredential(validSealedBlob()))
        assertFalse(StoreValidation.isValidSealedCredential("plaintext-device-token-123456"))
        assertFalse(StoreValidation.isValidSealedCredential("v2:AAAA:BBBB"))
    }

    @Test
    fun metadataModelsExcludeSecretOrPrivateKeyFields() {
        val classes = listOf(
            DeviceIdentityMetadata::class.java,
            PairingMetadata::class.java,
            CompanionSettings::class.java,
        )
        for (cls in classes) {
            for (field in cls.declaredFields) {
                assertFalse(
                    "Unexpected secret-like field '${field.name}' on ${cls.simpleName}",
                    StoreValidation.isForbiddenSecretKey(field.name),
                )
            }
        }
    }

    @Test
    fun persistsPairingMetadataAndSealedCredentialAndClearsOnUnpair() = runTest {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        try {
            val file = File(tempFolder.root, "nexus_test.preferences_pb")
            val ds = PreferenceDataStoreFactory.create(scope = scope) { file }
            val store = DataStoreCompanionStore(ds)
            val meta = PairingMetadata(
                hostId = "nexus-host1234",
                hostCertFingerprint = "a".repeat(64),
                deviceId = "phone-a146b",
                displayName = "Galaxy A14",
                kind = "android_phone",
                pairedAtMs = 1_798_500_000_000L,
                lastPort = 48731,
                lastHost = "127.0.0.1",
                pairingStatus = PairingMetadata.STATUS_PAIRED,
            )
            val sealed = validSealedBlob()

            store.savePairingWithSealedCredential(meta, sealed)

            assertEquals(meta, store.pairingMetadata.first())
            assertEquals(sealed, store.sealedCredential.first())

            store.updatePairingStatus(PairingMetadata.STATUS_REVOKED)
            assertEquals(PairingMetadata.STATUS_REVOKED, store.pairingMetadata.first()?.pairingStatus)

            store.clearPairing()
            assertNull(store.pairingMetadata.first())
            assertNull(store.sealedCredential.first())
        } finally {
            scope.cancel()
        }
    }

    @Test
    fun rejectsPlaintextTokenAndInvalidMetadata() = runTest {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        try {
            val file = File(tempFolder.root, "nexus_reject.preferences_pb")
            val ds = PreferenceDataStoreFactory.create(scope = scope) { file }
            val store = DataStoreCompanionStore(ds)
            val valid = PairingMetadata(
                hostId = "nexus-host1234",
                hostCertFingerprint = "b".repeat(64),
                deviceId = "phone-a146b",
                displayName = "Galaxy A14",
                kind = "android_phone",
                pairedAtMs = 1_798_500_000_000L,
                lastHost = "127.0.0.1",
            )

            val plainRejected = try {
                store.savePairingWithSealedCredential(valid, "raw_plaintext_token_1234567890")
                false
            } catch (_: IllegalArgumentException) {
                true
            }
            assertTrue(plainRejected)
            assertNull(store.pairingMetadata.first())
            assertNull(store.sealedCredential.first())

            val badMetaRejected = try {
                store.savePairing(valid.copy(hostCertFingerprint = "invalid"))
                false
            } catch (_: IllegalArgumentException) {
                true
            }
            assertTrue(badMetaRejected)
        } finally {
            scope.cancel()
        }
    }
}
