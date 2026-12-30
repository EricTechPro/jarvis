package com.nexus.companion.core.capabilities

import com.nexus.companion.core.protocol.CapabilityIds
import com.nexus.companion.core.protocol.DeviceErrorCodes
import com.nexus.companion.core.protocol.ProtocolConstants
import kotlinx.serialization.json.JsonObject

enum class PolicyLevel {
    SAFE,
    ASK,
    BLOCK,
}

enum class CapabilityRiskLevel {
    LOW,
    MEDIUM,
    HIGH,
    CRITICAL,
}

enum class CapabilityAvailability {
    AVAILABLE,
    UNAVAILABLE,
    REQUIRES_PERMISSION,
    REQUIRES_APPROVAL,
    BLOCKED,
}

/** Explicit permission lifecycle states; unknown/missing permissions default to UNAVAILABLE (deny-by-default). */
enum class PermissionState {
    NOT_REQUESTED,
    NOT_REQUIRED,
    GRANTED,
    DENIED,
    DENIED_PERMANENTLY,
    REQUIRES_USER_APPROVAL,
    UNAVAILABLE,
}

data class CapabilitySpec(
    val id: String,
    val label: String,
    val policy: PolicyLevel,
    val requiredPermissions: List<String> = emptyList(),
    val description: String = "",
    val riskLevel: CapabilityRiskLevel = CapabilityRiskLevel.LOW,
    val requiresUserApproval: Boolean = (policy == PolicyLevel.ASK),
    val supportedDeviceKinds: Set<String> = ProtocolConstants.DEVICE_KINDS,
    val availableInMvp: Boolean = true,
)

data class UnsupportedOperationError(
    val capability: String,
    val code: String = DeviceErrorCodes.UNSUPPORTED_PRIVILEGE,
    val message: String,
)

sealed interface CapabilityResult {
    data class Success(val status: String = "done", val message: String, val data: JsonObject? = null) : CapabilityResult
    data class Failure(val code: String, val message: String) : CapabilityResult
}

/** Shared registry matching device-protocol.mjs CAPABILITIES (no arbitrary shell execution). */
object CapabilityRegistry {
    private val PHONE_ONLY = setOf("android_phone")
    private val TV_ONLY = setOf("android_tv")
    private val PHONE_AND_TV = ProtocolConstants.DEVICE_KINDS

    private val specs: Map<String, CapabilitySpec> = listOf(
        CapabilitySpec(
            id = CapabilityIds.DEVICE_STATUS,
            label = "Device status",
            policy = PolicyLevel.SAFE,
            description = "Read basic device model, OS version, and battery status.",
            riskLevel = CapabilityRiskLevel.LOW,
            supportedDeviceKinds = PHONE_AND_TV,
            availableInMvp = true,
        ),
        CapabilitySpec(
            id = CapabilityIds.DEVICE_LOCATE,
            label = "Locate device (ring/vibrate)",
            policy = PolicyLevel.SAFE,
            requiredPermissions = listOf("android.permission.VIBRATE"),
            description = "Play a bounded alert ringtone or vibrate to help find the phone.",
            riskLevel = CapabilityRiskLevel.LOW,
            supportedDeviceKinds = PHONE_ONLY,
            availableInMvp = true,
        ),
        CapabilitySpec(
            id = CapabilityIds.MEDIA_CONTROL,
            label = "Media playback control",
            policy = PolicyLevel.SAFE,
            description = "Send predefined play, pause, skip, or volume actions to active media.",
            riskLevel = CapabilityRiskLevel.LOW,
            supportedDeviceKinds = PHONE_AND_TV,
            availableInMvp = true,
        ),
        CapabilitySpec(
            id = CapabilityIds.APP_OPEN,
            label = "Open app",
            policy = PolicyLevel.SAFE,
            description = "Launch an allowlisted or validated installed Android app.",
            riskLevel = CapabilityRiskLevel.LOW,
            supportedDeviceKinds = PHONE_AND_TV,
            availableInMvp = true,
        ),
        CapabilitySpec(
            id = CapabilityIds.TV_OPEN_CONTENT,
            label = "Open content on TV",
            policy = PolicyLevel.SAFE,
            description = "Search or open media content on Android TV / Google TV (D4.10).",
            riskLevel = CapabilityRiskLevel.LOW,
            supportedDeviceKinds = TV_ONLY,
            availableInMvp = false,
        ),
        CapabilitySpec(
            id = CapabilityIds.TV_NAV,
            label = "TV remote navigation",
            policy = PolicyLevel.SAFE,
            description = "Send predefined D-pad, back, home, or menu keys on TV (D4.10).",
            riskLevel = CapabilityRiskLevel.LOW,
            supportedDeviceKinds = TV_ONLY,
            availableInMvp = false,
        ),
        CapabilitySpec(
            id = CapabilityIds.PHONE_CALL,
            label = "Place phone call",
            policy = PolicyLevel.ASK,
            requiredPermissions = listOf("android.permission.CALL_PHONE"),
            description = "Initiate an outbound phone call after explicit user approval (out of MVP scope).",
            riskLevel = CapabilityRiskLevel.HIGH,
            supportedDeviceKinds = PHONE_ONLY,
            availableInMvp = false,
        ),
        CapabilitySpec(
            id = CapabilityIds.TV_POWER_OFF,
            label = "Turn off TV",
            policy = PolicyLevel.ASK,
            description = "Request TV standby or power off after explicit user approval (D4.10).",
            riskLevel = CapabilityRiskLevel.MEDIUM,
            supportedDeviceKinds = TV_ONLY,
            availableInMvp = false,
        ),
        CapabilitySpec(
            id = CapabilityIds.FILE_TRANSFER,
            label = "Transfer file",
            policy = PolicyLevel.ASK,
            description = "Send a validated file after explicit user approval (out of MVP scope).",
            riskLevel = CapabilityRiskLevel.HIGH,
            supportedDeviceKinds = PHONE_AND_TV,
            availableInMvp = false,
        ),
        CapabilitySpec(
            id = CapabilityIds.SCREEN_MIRROR,
            label = "Mirror device screen",
            policy = PolicyLevel.ASK,
            description = "Mirror screen content after explicit user approval (out of MVP scope).",
            riskLevel = CapabilityRiskLevel.HIGH,
            supportedDeviceKinds = PHONE_AND_TV,
            availableInMvp = false,
        ),
        CapabilitySpec(
            id = CapabilityIds.DEVICE_REBOOT,
            label = "Reboot device (requires confirmation)",
            policy = PolicyLevel.ASK,
            description = "Request device reboot after explicit user approval (out of MVP scope; privileged).",
            riskLevel = CapabilityRiskLevel.CRITICAL,
            supportedDeviceKinds = PHONE_AND_TV,
            availableInMvp = false,
        ),
    ).associateBy { it.id }

    fun all(): Collection<CapabilitySpec> = specs.values

    fun specFor(capability: String): CapabilitySpec? = specs[capability]

    fun policyFor(capability: String): PolicyLevel = specs[capability]?.policy ?: PolicyLevel.BLOCK

    fun isKnown(capability: String): Boolean = capability in specs

    fun forDeviceKind(deviceKind: String): List<CapabilitySpec> =
        specs.values.filter { deviceKind in it.supportedDeviceKinds }

    fun mvpForDeviceKind(deviceKind: String): List<CapabilitySpec> =
        specs.values.filter { deviceKind in it.supportedDeviceKinds && it.availableInMvp }
}

interface CapabilityExecutor {
    val supportedCapabilities: Set<String>
    suspend fun execute(capability: String, params: JsonObject): CapabilityResult
}
