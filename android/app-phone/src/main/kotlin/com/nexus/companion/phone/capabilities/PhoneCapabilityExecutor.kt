package com.nexus.companion.phone.capabilities

import com.nexus.companion.core.capabilities.CapabilityExecutor
import com.nexus.companion.core.capabilities.CapabilityResult
import com.nexus.companion.core.protocol.CapabilityIds
import com.nexus.companion.core.protocol.DeviceErrorCodes
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.put

/**
 * Phone MVP implementation of [CapabilityExecutor].
 * Kept strictly private inside NexusCompanionApp and only reachable through GuardedCapabilityExecutor.
 */
class PhoneCapabilityExecutor internal constructor(
    private val deviceModel: String,
    private val androidVersion: String,
    private val readBattery: () -> BatteryStatus,
    private val startLocate: (mode: String) -> Boolean,
    private val runMediaAction: (action: String) -> CapabilityResult,
    private val launchApp: (app: String) -> CapabilityResult,
) : CapabilityExecutor {
    override val supportedCapabilities: Set<String> = SUPPORTED_PHONE_MVP_CAPABILITIES

    override suspend fun execute(capability: String, params: JsonObject): CapabilityResult {
        return when (capability) {
            CapabilityIds.DEVICE_STATUS -> handleStatus()
            CapabilityIds.DEVICE_LOCATE -> handleLocate(params)
            CapabilityIds.MEDIA_CONTROL -> handleMedia(params)
            CapabilityIds.APP_OPEN -> handleAppOpen(params)
            else -> CapabilityResult.Failure(
                DeviceErrorCodes.UNSUPPORTED_PRIVILEGE,
                "Capability \"$capability\" is not supported in this companion build.",
            )
        }
    }

    private fun handleStatus(): CapabilityResult {
        val battery = readBattery()
        val data = buildJsonObject {
            put("model", deviceModel)
            put("androidVersion", androidVersion)
            put("isTv", false)
            battery.percent?.let { put("batteryPct", it) }
            put("charging", battery.charging)
            put("batteryStatus", battery.statusLabel)
            battery.temperatureC?.let { put("temperatureC", it) }
            put("powerSave", battery.powerSaveMode)
        }
        val batteryPart = battery.percent?.let { ", battery $it%" } ?: ""
        return CapabilityResult.Success(
            status = "done",
            message = "$deviceModel is online (Android $androidVersion$batteryPart).",
            data = data,
        )
    }

    private fun handleLocate(params: JsonObject): CapabilityResult {
        val mode = (params["mode"] as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull ?: "both"
        return if (startLocate(mode)) {
            CapabilityResult.Success(
                status = "done",
                message = "Locate alert started (mode: $mode, auto-stops in 15s).",
            )
        } else {
            CapabilityResult.Failure(
                DeviceErrorCodes.INVALID_MESSAGE,
                "Invalid locate mode \"$mode\".",
            )
        }
    }

    private fun handleMedia(params: JsonObject): CapabilityResult {
        val action = (params["action"] as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull
            ?: return CapabilityResult.Failure(DeviceErrorCodes.INVALID_MESSAGE, "Missing media action.")
        return runMediaAction(action)
    }

    private fun handleAppOpen(params: JsonObject): CapabilityResult {
        val app = (params["app"] as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull
            ?: return CapabilityResult.Failure(DeviceErrorCodes.INVALID_MESSAGE, "Missing app identifier.")
        return launchApp(app)
    }

    companion object {
        val SUPPORTED_PHONE_MVP_CAPABILITIES: Set<String> = setOf(
            CapabilityIds.DEVICE_STATUS,
            CapabilityIds.DEVICE_LOCATE,
            CapabilityIds.MEDIA_CONTROL,
            CapabilityIds.APP_OPEN,
        )
    }
}
