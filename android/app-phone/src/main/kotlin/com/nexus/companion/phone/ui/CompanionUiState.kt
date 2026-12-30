package com.nexus.companion.phone.ui

import com.nexus.companion.core.capabilities.CapabilityAvailability
import com.nexus.companion.core.capabilities.CapabilityRiskLevel
import com.nexus.companion.core.capabilities.PermissionState
import com.nexus.companion.core.capabilities.PolicyLevel
import com.nexus.companion.core.crypto.CertificateFingerprint
import com.nexus.companion.core.network.ConnectionState
import com.nexus.companion.core.network.NexusEndpoint
import com.nexus.companion.core.protocol.NexusAuthCodec
import com.nexus.companion.core.protocol.ProtocolConstants
import com.nexus.companion.core.store.CompanionSettings
import com.nexus.companion.core.store.PairingMetadata
import com.nexus.companion.core.store.StoreValidation
import com.nexus.companion.phone.capabilities.BatteryStatus

enum class AppRoute(val label: String, val badge: String) {
    DASHBOARD("Home", "H"),
    PAIRING("Pair", "P"),
    PERMISSIONS("Access", "A"),
    SETTINGS("Settings", "S"),
}

data class CapabilityDisplayItem(
    val id: String,
    val label: String,
    val description: String,
    val policy: PolicyLevel,
    val riskLevel: CapabilityRiskLevel,
    val availability: CapabilityAvailability,
    val isMvp: Boolean,
)

data class PendingPairingApproval(
    val host: String,
    val port: Int,
    val normalizedFingerprint: String,
    val displayName: String,
    val capabilities: List<String>,
)

data class ManualPairingForm(
    val host: String = "127.0.0.1",
    val portText: String = NexusEndpoint.DEFAULT_PORT.toString(),
    val fingerprint: String = "",
    val pairingCode: String = "",
    val displayName: String = "",
)

sealed interface PairingUiStatus {
    data object Idle : PairingUiStatus
    data object Submitting : PairingUiStatus
    data class Succeeded(val deviceId: String, val hostId: String) : PairingUiStatus
    data class Failed(val code: String, val message: String) : PairingUiStatus
}

data class CompanionUiState(
    val route: AppRoute = AppRoute.DASHBOARD,
    val connectionState: ConnectionState = ConnectionState.Disconnected,
    val pairingMetadata: PairingMetadata? = null,
    val settings: CompanionSettings = CompanionSettings(),
    val batteryStatus: BatteryStatus? = null,
    val notificationPermission: PermissionState = PermissionState.NOT_REQUESTED,
    val vibratePermission: PermissionState = PermissionState.NOT_REQUESTED,
    val capabilities: List<CapabilityDisplayItem> = emptyList(),
    val locateActive: Boolean = false,
    val devicePublicKeyFingerprint: String? = null,
    val pairingForm: ManualPairingForm = ManualPairingForm(),
    val pairingValidationError: String? = null,
    val pendingApproval: PendingPairingApproval? = null,
    val pairingStatus: PairingUiStatus = PairingUiStatus.Idle,
    val settingsMessage: String? = null,
    val preferredPortInput: String = NexusEndpoint.DEFAULT_PORT.toString(),
    val unpairConfirmOpen: Boolean = false,
)

/** Pure JVM validator for manual pairing input (never logs or persists pairing codes). */
object ManualPairingValidator {
    data class ValidatedInput(
        val host: String,
        val port: Int,
        val normalizedFingerprint: String,
        val pairingCode: String,
        val displayName: String,
    )

    sealed interface Result {
        data class Ok(val value: ValidatedInput) : Result
        data class Invalid(val message: String) : Result
    }

    fun validate(form: ManualPairingForm): Result {
        val host = form.host.trim()
        if (!StoreValidation.isValidHost(host)) {
            return Result.Invalid("Enter a valid host or IP address (for adb reverse use 127.0.0.1).")
        }
        val port = form.portText.trim().toIntOrNull()
        if (port == null || !StoreValidation.isValidPort(port)) {
            return Result.Invalid("Enter a valid port between 1 and 65535.")
        }
        val fp = CertificateFingerprint.normalizeHex(form.fingerprint)
            ?: return Result.Invalid("Enter a valid 64-character SHA-256 certificate fingerprint.")
        val code = form.pairingCode.trim()
        if (!NexusAuthCodec.isValidPairingCode(code)) {
            return Result.Invalid("Enter the exact 6-digit pairing code shown on your desktop.")
        }
        val name = form.displayName.trim()
        if (name.isEmpty() || name.length > 60 || ProtocolConstants.CONTROL_CHAR_REGEX.containsMatchIn(name)) {
            return Result.Invalid("Enter a display name between 1 and 60 characters without control characters.")
        }
        return Result.Ok(
            ValidatedInput(
                host = host,
                port = port,
                normalizedFingerprint = fp,
                pairingCode = code,
                displayName = name,
            ),
        )
    }

    fun formatFingerprintGrouped(hex: String): String {
        val normalized = CertificateFingerprint.normalizeHex(hex) ?: return hex
        return normalized.uppercase().chunked(4).joinToString(" ")
    }
}
