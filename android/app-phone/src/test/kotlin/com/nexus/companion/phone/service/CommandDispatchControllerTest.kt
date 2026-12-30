package com.nexus.companion.phone.service

import com.nexus.companion.core.capabilities.CapabilityEvaluator
import com.nexus.companion.core.capabilities.CapabilityExecutor
import com.nexus.companion.core.capabilities.CapabilityResult
import com.nexus.companion.core.capabilities.GuardedCapabilityExecutor
import com.nexus.companion.core.capabilities.PermissionSnapshot
import com.nexus.companion.core.capabilities.PermissionState
import com.nexus.companion.core.protocol.CancelEnvelope
import com.nexus.companion.core.protocol.CapabilityIds
import com.nexus.companion.core.protocol.CommandEnvelope
import com.nexus.companion.core.protocol.DeviceErrorCodes
import com.nexus.companion.core.protocol.ResponseEnvelope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class CommandDispatchControllerTest {
    private val phoneCaps = setOf(
        CapabilityIds.DEVICE_STATUS,
        CapabilityIds.DEVICE_LOCATE,
        CapabilityIds.MEDIA_CONTROL,
        CapabilityIds.APP_OPEN,
    )

    @Test
    fun dispatchesAllowedCommandDeniesMissingPermissionAndIgnoresWrongTarget() = runTest {
        val responses = mutableListOf<ResponseEnvelope>()
        var delegateCalls = 0
        val delegate = object : CapabilityExecutor {
            override val supportedCapabilities = phoneCaps
            override suspend fun execute(capability: String, params: JsonObject): CapabilityResult {
                delegateCalls += 1
                return CapabilityResult.Success(message = "ok:$capability")
            }
        }
        val guarded = GuardedCapabilityExecutor(
            evaluator = CapabilityEvaluator(supportedOnDevice = phoneCaps),
            permissionsProvider = { PermissionSnapshot.EMPTY },
            delegate = delegate,
        )
        val controller = CommandDispatchController(
            deviceId = "phone-001",
            guardedExecutor = guarded,
            sendResponse = { responses.add(it) },
            scope = this,
            nowMs = { 1_798_500_000_000L },
        )

        // Wrong target device is ignored.
        controller.handleEnvelope(
            CommandEnvelope(
                cmdId = "cmd-00000001",
                sessionId = "session_1234567890",
                ts = 1_798_500_000_000L,
                seq = 1L,
                targetDeviceId = "other-device",
                capability = CapabilityIds.DEVICE_STATUS,
            ),
        )
        runCurrent()
        assertEquals(0, responses.size)
        assertEquals(0, delegateCalls)

        // Missing VIBRATE permission blocked by GuardedCapabilityExecutor.
        controller.handleEnvelope(
            CommandEnvelope(
                cmdId = "cmd-00000002",
                sessionId = "session_1234567890",
                ts = 1_798_500_000_000L,
                seq = 2L,
                targetDeviceId = "phone-001",
                capability = CapabilityIds.DEVICE_LOCATE,
            ),
        )
        runCurrent()
        assertEquals(1, responses.size)
        assertFalse(responses[0].ok)
        assertEquals(DeviceErrorCodes.CAPABILITY_DENIED, responses[0].errorCode)
        assertEquals(0, delegateCalls)

        // Allowed device.status executes once.
        controller.handleEnvelope(
            CommandEnvelope(
                cmdId = "cmd-00000003",
                sessionId = "session_1234567890",
                ts = 1_798_500_000_000L,
                seq = 3L,
                targetDeviceId = "phone-001",
                capability = CapabilityIds.DEVICE_STATUS,
            ),
        )
        runCurrent()
        assertEquals(2, responses.size)
        assertTrue(responses[1].ok)
        assertEquals("done", responses[1].status)
        assertEquals(1, delegateCalls)
    }

    @Test
    fun cancelEnvelopeCancelsInFlightJobAndTriggersLocateCancelHook() = runTest {
        val responses = mutableListOf<ResponseEnvelope>()
        var cancelledLocateCmdId: String? = null
        val delegate = object : CapabilityExecutor {
            override val supportedCapabilities = phoneCaps
            override suspend fun execute(capability: String, params: JsonObject): CapabilityResult {
                delay(5_000L)
                return CapabilityResult.Success(message = "late")
            }
        }
        val guarded = GuardedCapabilityExecutor(
            evaluator = CapabilityEvaluator(supportedOnDevice = phoneCaps),
            permissionsProvider = {
                PermissionSnapshot(mapOf("android.permission.VIBRATE" to PermissionState.GRANTED))
            },
            delegate = delegate,
        )
        val controller = CommandDispatchController(
            deviceId = "phone-001",
            guardedExecutor = guarded,
            sendResponse = { responses.add(it) },
            onCancelLocate = { cancelledLocateCmdId = it },
            scope = this,
        )

        controller.handleEnvelope(
            CommandEnvelope(
                cmdId = "cmd-00000010",
                sessionId = "session_1234567890",
                ts = 1_798_500_000_000L,
                seq = 1L,
                targetDeviceId = "phone-001",
                capability = CapabilityIds.DEVICE_LOCATE,
                params = buildJsonObject { put("mode", "ring") },
            ),
        )
        runCurrent()
        assertEquals(1, controller.activeCommandCount())

        controller.handleEnvelope(
            CancelEnvelope(
                cmdId = "cmd-00000010",
                sessionId = "session_1234567890",
                ts = 1_798_500_000_010L,
            ),
        )
        advanceTimeBy(100L)
        runCurrent()
        assertEquals("cmd-00000010", cancelledLocateCmdId)
        assertEquals(0, controller.activeCommandCount())
        assertEquals(1, responses.size)
        assertFalse(responses[0].ok)
        assertEquals(DeviceErrorCodes.COMMAND_CANCELLED, responses[0].errorCode)
    }

    @Test
    fun delegateExceptionReturnsSanitizedInternalError() = runTest {
        val responses = mutableListOf<ResponseEnvelope>()
        val delegate = object : CapabilityExecutor {
            override val supportedCapabilities = phoneCaps
            override suspend fun execute(capability: String, params: JsonObject): CapabilityResult {
                throw IllegalStateException("sensitive internal detail")
            }
        }
        val guarded = GuardedCapabilityExecutor(
            evaluator = CapabilityEvaluator(supportedOnDevice = phoneCaps),
            permissionsProvider = { PermissionSnapshot.EMPTY },
            delegate = delegate,
        )
        val controller = CommandDispatchController(
            deviceId = "phone-001",
            guardedExecutor = guarded,
            sendResponse = { responses.add(it) },
            scope = this,
        )
        controller.handleEnvelope(
            CommandEnvelope(
                cmdId = "cmd-00000020",
                sessionId = "session_1234567890",
                ts = 1_798_500_000_000L,
                seq = 1L,
                targetDeviceId = "phone-001",
                capability = CapabilityIds.DEVICE_STATUS,
            ),
        )
        runCurrent()
        assertEquals(1, responses.size)
        assertFalse(responses[0].ok)
        assertEquals(DeviceErrorCodes.INTERNAL_ERROR, responses[0].errorCode)
        assertFalse(responses[0].message.contains("sensitive internal detail"))
    }
}
