package com.nexus.companion.core.capabilities

import com.nexus.companion.core.protocol.CapabilityIds
import com.nexus.companion.core.protocol.DeviceErrorCodes
import kotlinx.serialization.json.JsonObject

enum class PolicyLevel {
    SAFE,
    ASK,
    BLOCK,
}

enum class PermissionState {
    GRANTED,
    DENIED,
    PERMANENTLY_DENIED,
    NOT_REQUIRED,
    UNSUPPORTED,
}

data class CapabilitySpec(
    val id: String,
    val label: String,
    val policy: PolicyLevel,
    val requiredPermissions: List<String> = emptyList(),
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
    private val specs: Map<String, CapabilitySpec> = listOf(
        CapabilitySpec(CapabilityIds.DEVICE_STATUS, "Device status", PolicyLevel.SAFE),
        CapabilitySpec(CapabilityIds.DEVICE_LOCATE, "Locate device (ring/vibrate)", PolicyLevel.SAFE),
        CapabilitySpec(CapabilityIds.MEDIA_CONTROL, "Media playback control", PolicyLevel.SAFE),
        CapabilitySpec(CapabilityIds.APP_OPEN, "Open app", PolicyLevel.SAFE),
        CapabilitySpec(CapabilityIds.TV_OPEN_CONTENT, "Open content on TV", PolicyLevel.SAFE),
        CapabilitySpec(CapabilityIds.TV_NAV, "TV remote navigation", PolicyLevel.SAFE),
        CapabilitySpec(CapabilityIds.PHONE_CALL, "Place phone call", PolicyLevel.ASK, listOf("android.permission.CALL_PHONE")),
        CapabilitySpec(CapabilityIds.TV_POWER_OFF, "Turn off TV", PolicyLevel.ASK),
        CapabilitySpec(CapabilityIds.FILE_TRANSFER, "Transfer file", PolicyLevel.ASK),
        CapabilitySpec(CapabilityIds.SCREEN_MIRROR, "Mirror device screen", PolicyLevel.ASK),
        CapabilitySpec(CapabilityIds.DEVICE_REBOOT, "Reboot device (requires confirmation)", PolicyLevel.ASK),
    ).associateBy { it.id }

    fun all(): Collection<CapabilitySpec> = specs.values

    fun specFor(capability: String): CapabilitySpec? = specs[capability]

    fun policyFor(capability: String): PolicyLevel = specs[capability]?.policy ?: PolicyLevel.BLOCK

    fun isKnown(capability: String): Boolean = capability in specs
}

interface CapabilityExecutor {
    val supportedCapabilities: Set<String>
    suspend fun execute(capability: String, params: JsonObject): CapabilityResult
}
