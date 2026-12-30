package com.nexus.companion.phone.capabilities

import com.nexus.companion.core.capabilities.CapabilityEvaluator
import com.nexus.companion.core.capabilities.CapabilityRequest
import com.nexus.companion.core.capabilities.CapabilityResult
import com.nexus.companion.core.capabilities.GuardedCapabilityExecutor
import com.nexus.companion.core.capabilities.PermissionSnapshot
import com.nexus.companion.core.capabilities.PermissionState
import com.nexus.companion.core.protocol.CapabilityIds
import com.nexus.companion.core.protocol.DeviceErrorCodes
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class PhoneCapabilityExecutorTest {
    private fun createExecutor(
        locateResult: Boolean = true,
        mediaResult: CapabilityResult = CapabilityResult.Success(message = "ok"),
        appResult: CapabilityResult = CapabilityResult.Success(status = "prompted", message = "tap to open"),
    ) = PhoneCapabilityExecutor(
        deviceModel = "SM-A146B",
        androidVersion = "15",
        readBattery = {
            BatteryStatus(
                percent = 82,
                charging = false,
                statusLabel = "discharging",
                temperatureC = 31.5,
                powerSaveMode = false,
            )
        },
        startLocate = { locateResult },
        runMediaAction = { mediaResult },
        launchApp = { appResult },
    )

    @Test
    fun returnsStructuredDeviceStatusAndBlocksDeferredCapabilities() = runTest {
        val executor = createExecutor()
        val status = executor.execute(CapabilityIds.DEVICE_STATUS, buildJsonObject {}) as CapabilityResult.Success
        assertEquals(82, status.data?.get("batteryPct")?.jsonPrimitive?.int)
        assertEquals("SM-A146B", status.data?.get("model")?.jsonPrimitive?.content)
        assertEquals("15", status.data?.get("androidVersion")?.jsonPrimitive?.content)

        for (blocked in listOf(
            CapabilityIds.PHONE_CALL,
            CapabilityIds.FILE_TRANSFER,
            CapabilityIds.SCREEN_MIRROR,
            CapabilityIds.DEVICE_REBOOT,
            CapabilityIds.TV_NAV,
            "shell.exec",
        )) {
            val res = executor.execute(blocked, buildJsonObject {}) as CapabilityResult.Failure
            assertEquals(DeviceErrorCodes.UNSUPPORTED_PRIVILEGE, res.code)
        }
    }

    @Test
    fun guardedExecutionBlocksMissingVibratePermissionAndAllowsValidRequests() = runTest {
        val raw = createExecutor()
        val guarded = GuardedCapabilityExecutor(
            evaluator = CapabilityEvaluator(supportedOnDevice = PhoneCapabilityExecutor.SUPPORTED_PHONE_MVP_CAPABILITIES),
            permissionsProvider = { PermissionSnapshot.EMPTY },
            delegate = raw,
        )

        val deniedLocate = guarded.execute(
            CapabilityRequest(cmdId = "cmd-00000100", deviceKind = "android_phone", capability = CapabilityIds.DEVICE_LOCATE),
        ) as CapabilityResult.Failure
        assertEquals(DeviceErrorCodes.CAPABILITY_DENIED, deniedLocate.code)

        val grantedGuarded = GuardedCapabilityExecutor(
            evaluator = CapabilityEvaluator(supportedOnDevice = PhoneCapabilityExecutor.SUPPORTED_PHONE_MVP_CAPABILITIES),
            permissionsProvider = {
                PermissionSnapshot(mapOf("android.permission.VIBRATE" to PermissionState.GRANTED))
            },
            delegate = raw,
        )
        val okLocate = grantedGuarded.execute(
            CapabilityRequest(
                cmdId = "cmd-00000101",
                deviceKind = "android_phone",
                capability = CapabilityIds.DEVICE_LOCATE,
                params = buildJsonObject { put("mode", "ring") },
            ),
        )
        assertTrue(okLocate is CapabilityResult.Success)

        val badApp = grantedGuarded.execute(
            CapabilityRequest(
                cmdId = "cmd-00000102",
                deviceKind = "android_phone",
                capability = CapabilityIds.APP_OPEN,
                params = buildJsonObject { put("app", "youtube; id") },
            ),
        ) as CapabilityResult.Failure
        assertEquals(DeviceErrorCodes.INVALID_MESSAGE, badApp.code)

        val promptedApp = grantedGuarded.execute(
            CapabilityRequest(
                cmdId = "cmd-00000103",
                deviceKind = "android_phone",
                capability = CapabilityIds.APP_OPEN,
                params = buildJsonObject { put("app", "YouTube") },
            ),
        ) as CapabilityResult.Success
        assertEquals("prompted", promptedApp.status)
    }
}
