package com.nexus.companion.core.store

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class StoreMetadataTest {
    @Test
    fun validatesFingerprintsAndPorts() {
        assertTrue(StoreValidation.isValidFingerprintHex("a".repeat(64)))
        assertTrue(StoreValidation.isValidFingerprintHex("A".repeat(64)))
        assertFalse(StoreValidation.isValidFingerprintHex("short"))
        assertFalse(StoreValidation.isValidFingerprintHex("g".repeat(64)))

        assertTrue(StoreValidation.isValidPort(48731))
        assertFalse(StoreValidation.isValidPort(0))
        assertFalse(StoreValidation.isValidPort(70000))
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
}
