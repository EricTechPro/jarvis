package com.nexus.companion.core.store

import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.intPreferencesKey
import androidx.datastore.preferences.core.longPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import com.nexus.companion.core.protocol.ProtocolConstants
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map

/** Non-sensitive metadata referencing an identity held inside Android Keystore. */
data class DeviceIdentityMetadata(
    val deviceId: String,
    val displayName: String,
    val kind: String,
    val keyAlias: String,
    val createdAtMs: Long,
)

/**
 * Non-sensitive pairing metadata persisted in DataStore Preferences.
 * Never store private keys, bearer tokens, pairing codes, or credentials here.
 */
data class PairingMetadata(
    val hostId: String,
    val hostCertFingerprint: String,
    val deviceId: String,
    val displayName: String,
    val kind: String,
    val pairedAtMs: Long,
    val lastPort: Int = DEFAULT_PORT,
) {
    companion object {
        const val DEFAULT_PORT = 48731
    }
}

data class CompanionSettings(
    val autoReconnect: Boolean = true,
    val preferredPort: Int = PairingMetadata.DEFAULT_PORT,
)

object StoreValidation {
    private val SHA256_HEX_REGEX = Regex("^[0-9a-f]{64}$")

    fun isValidFingerprintHex(hex: String): Boolean = SHA256_HEX_REGEX.matches(hex.lowercase())

    fun isValidPort(port: Int): Boolean = port in 1..65535

    fun isForbiddenSecretKey(name: String): Boolean =
        ProtocolConstants.SECRET_KEY_REGEX.matches(name) || name in ProtocolConstants.FORBIDDEN_KEYS
}

interface CompanionStore {
    val pairingMetadata: Flow<PairingMetadata?>
    val settings: Flow<CompanionSettings>

    suspend fun savePairing(metadata: PairingMetadata)
    suspend fun clearPairing()
    suspend fun updateSettings(settings: CompanionSettings)
}

/** DataStore Preferences implementation for D4.8 non-sensitive companion metadata. */
class DataStoreCompanionStore(
    private val dataStore: DataStore<Preferences>,
) : CompanionStore {
    override val pairingMetadata: Flow<PairingMetadata?> = dataStore.data.map { prefs ->
        val hostId = prefs[KEY_HOST_ID] ?: return@map null
        val hostFp = prefs[KEY_HOST_CERT_FP] ?: return@map null
        val deviceId = prefs[KEY_DEVICE_ID] ?: return@map null
        val displayName = prefs[KEY_DISPLAY_NAME] ?: deviceId
        val kind = prefs[KEY_DEVICE_KIND] ?: return@map null
        val pairedAtMs = prefs[KEY_PAIRED_AT_MS] ?: 0L
        val lastPort = prefs[KEY_LAST_PORT] ?: PairingMetadata.DEFAULT_PORT
        PairingMetadata(
            hostId = hostId,
            hostCertFingerprint = hostFp,
            deviceId = deviceId,
            displayName = displayName,
            kind = kind,
            pairedAtMs = pairedAtMs,
            lastPort = lastPort,
        )
    }

    override val settings: Flow<CompanionSettings> = dataStore.data.map { prefs ->
        CompanionSettings(
            autoReconnect = prefs[KEY_AUTO_RECONNECT] ?: true,
            preferredPort = prefs[KEY_PREFERRED_PORT] ?: PairingMetadata.DEFAULT_PORT,
        )
    }

    override suspend fun savePairing(metadata: PairingMetadata) {
        require(ProtocolConstants.DEVICE_ID_REGEX.matches(metadata.deviceId)) {
            "Invalid deviceId format."
        }
        require(metadata.kind in ProtocolConstants.DEVICE_KINDS) {
            "Invalid device kind: ${metadata.kind}."
        }
        require(StoreValidation.isValidFingerprintHex(metadata.hostCertFingerprint)) {
            "hostCertFingerprint must be a 64-character SHA-256 hex digest."
        }
        require(StoreValidation.isValidPort(metadata.lastPort)) {
            "Port must be in 1..65535."
        }
        dataStore.edit { prefs ->
            prefs[KEY_HOST_ID] = metadata.hostId
            prefs[KEY_HOST_CERT_FP] = metadata.hostCertFingerprint.lowercase()
            prefs[KEY_DEVICE_ID] = metadata.deviceId
            prefs[KEY_DISPLAY_NAME] = metadata.displayName
            prefs[KEY_DEVICE_KIND] = metadata.kind
            prefs[KEY_PAIRED_AT_MS] = metadata.pairedAtMs
            prefs[KEY_LAST_PORT] = metadata.lastPort
        }
    }

    override suspend fun clearPairing() {
        dataStore.edit { prefs ->
            prefs.remove(KEY_HOST_ID)
            prefs.remove(KEY_HOST_CERT_FP)
            prefs.remove(KEY_DEVICE_ID)
            prefs.remove(KEY_DISPLAY_NAME)
            prefs.remove(KEY_DEVICE_KIND)
            prefs.remove(KEY_PAIRED_AT_MS)
            prefs.remove(KEY_LAST_PORT)
        }
    }

    override suspend fun updateSettings(settings: CompanionSettings) {
        require(StoreValidation.isValidPort(settings.preferredPort)) {
            "Port must be in 1..65535."
        }
        dataStore.edit { prefs ->
            prefs[KEY_AUTO_RECONNECT] = settings.autoReconnect
            prefs[KEY_PREFERRED_PORT] = settings.preferredPort
        }
    }

    private companion object {
        val KEY_HOST_ID = stringPreferencesKey("host_id")
        val KEY_HOST_CERT_FP = stringPreferencesKey("host_cert_fingerprint")
        val KEY_DEVICE_ID = stringPreferencesKey("device_id")
        val KEY_DISPLAY_NAME = stringPreferencesKey("display_name")
        val KEY_DEVICE_KIND = stringPreferencesKey("device_kind")
        val KEY_PAIRED_AT_MS = longPreferencesKey("paired_at_ms")
        val KEY_LAST_PORT = intPreferencesKey("last_port")

        val KEY_AUTO_RECONNECT = booleanPreferencesKey("auto_reconnect")
        val KEY_PREFERRED_PORT = intPreferencesKey("preferred_port")
    }
}
