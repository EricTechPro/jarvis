package com.nexus.companion.core.capabilities

import com.nexus.companion.core.protocol.CapabilityIds
import com.nexus.companion.core.protocol.DeviceErrorCodes
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class CapabilityEvaluatorTest {
    private val phoneMvpCaps = setOf(
        CapabilityIds.DEVICE_STATUS,
        CapabilityIds.DEVICE_LOCATE,
        CapabilityIds.MEDIA_CONTROL,
        CapabilityIds.APP_OPEN,
    )

    private val grantedVibrate = PermissionSnapshot(
        mapOf("android.permission.VIBRATE" to PermissionState.GRANTED),
    )

    @Test
    fun rejectsUnknownAndShellCapabilitiesByDefault() {
        val evaluator = CapabilityEvaluator(supportedOnDevice = phoneMvpCaps)
        for (cap in listOf("shell.exec", "adb.shell", "root.su", "")) {
            val decision = evaluator.evaluate(
                CapabilityRequest(cmdId = "cmd-00000001", deviceKind = "android_phone", capability = cap),
                grantedVibrate,
            )
            assertTrue(decision is CapabilityDecision.Deny)
            assertEquals(DeviceErrorCodes.POLICY_BLOCKED, (decision as CapabilityDecision.Deny).code)
        }
    }

    @Test
    fun allowsGrantedMvpCapabilitiesAndValidatesParams() {
        val evaluator = CapabilityEvaluator(supportedOnDevice = phoneMvpCaps)

        val status = evaluator.evaluate(
            CapabilityRequest(cmdId = "cmd-00000001", deviceKind = "android_phone", capability = CapabilityIds.DEVICE_STATUS),
            PermissionSnapshot.EMPTY,
        )
        assertTrue(status is CapabilityDecision.Allow)

        val locate = evaluator.evaluate(
            CapabilityRequest(
                cmdId = "cmd-00000002",
                deviceKind = "android_phone",
                capability = CapabilityIds.DEVICE_LOCATE,
                params = buildJsonObject { put("mode", "vibrate") },
            ),
            grantedVibrate,
        )
        assertTrue(locate is CapabilityDecision.Allow)

        val media = evaluator.evaluate(
            CapabilityRequest(
                cmdId = "cmd-00000003",
                deviceKind = "android_phone",
                capability = CapabilityIds.MEDIA_CONTROL,
                params = buildJsonObject { put("action", "pause") },
            ),
            PermissionSnapshot.EMPTY,
        )
        assertTrue(media is CapabilityDecision.Allow)

        val appOpen = evaluator.evaluate(
            CapabilityRequest(
                cmdId = "cmd-00000004",
                deviceKind = "android_phone",
                capability = CapabilityIds.APP_OPEN,
                params = buildJsonObject { put("app", "YouTube") },
            ),
            PermissionSnapshot.EMPTY,
        )
        assertTrue(appOpen is CapabilityDecision.Allow)
    }

    @Test
    fun deniesByDefaultWhenRequiredPermissionIsMissingOrUnavailable() {
        val evaluator = CapabilityEvaluator(supportedOnDevice = phoneMvpCaps)

        // Omitted from snapshot -> UNAVAILABLE -> Deny (deny-by-default).
        val unknownPerm = evaluator.evaluate(
            CapabilityRequest(cmdId = "cmd-00000010", deviceKind = "android_phone", capability = CapabilityIds.DEVICE_LOCATE),
            PermissionSnapshot.EMPTY,
        )
        assertTrue(unknownPerm is CapabilityDecision.Deny)
        assertEquals(DeviceErrorCodes.CAPABILITY_DENIED, (unknownPerm as CapabilityDecision.Deny).code)
        assertEquals(
            CapabilityAvailability.UNAVAILABLE,
            evaluator.availabilityFor(CapabilityIds.DEVICE_LOCATE, "android_phone", PermissionSnapshot.EMPTY),
        )

        // Explicit non-granted states -> NeedsPermission.
        for (state in listOf(
            PermissionState.NOT_REQUESTED,
            PermissionState.DENIED,
            PermissionState.DENIED_PERMANENTLY,
            PermissionState.REQUIRES_USER_APPROVAL,
        )) {
            val snap = PermissionSnapshot(mapOf("android.permission.VIBRATE" to state))
            val res = evaluator.evaluate(
                CapabilityRequest(cmdId = "cmd-00000011", deviceKind = "android_phone", capability = CapabilityIds.DEVICE_LOCATE),
                snap,
            )
            assertTrue("Expected NeedsPermission for $state", res is CapabilityDecision.NeedsPermission)
            assertEquals(state, (res as CapabilityDecision.NeedsPermission).missingPermissions["android.permission.VIBRATE"])
            assertEquals(
                CapabilityAvailability.REQUIRES_PERMISSION,
                evaluator.availabilityFor(CapabilityIds.DEVICE_LOCATE, "android_phone", snap),
            )
        }
    }

    @Test
    fun enforcesExplicitScopedApprovalForSensitiveCapabilities() {
        val mvpEvaluator = CapabilityEvaluator(supportedOnDevice = phoneMvpCaps + CapabilityIds.PHONE_CALL, enforceMvpScope = true)
        val outOfScope = mvpEvaluator.evaluate(
            CapabilityRequest(cmdId = "cmd-00000020", deviceKind = "android_phone", capability = CapabilityIds.PHONE_CALL),
            PermissionSnapshot(mapOf("android.permission.CALL_PHONE" to PermissionState.GRANTED)),
        )
        assertTrue(outOfScope is CapabilityDecision.Deny)
        assertEquals(DeviceErrorCodes.UNSUPPORTED_PRIVILEGE, (outOfScope as CapabilityDecision.Deny).code)

        val fullEvaluator = CapabilityEvaluator(supportedOnDevice = setOf(CapabilityIds.PHONE_CALL), enforceMvpScope = false)
        val callPerm = PermissionSnapshot(mapOf("android.permission.CALL_PHONE" to PermissionState.GRANTED))

        val missingApproval = fullEvaluator.evaluate(
            CapabilityRequest(cmdId = "cmd-00000021", deviceKind = "android_phone", capability = CapabilityIds.PHONE_CALL, nowMs = 1_000L),
            callPerm,
        )
        assertTrue(missingApproval is CapabilityDecision.NeedsApproval)
        assertEquals(CapabilityAvailability.REQUIRES_APPROVAL, fullEvaluator.availabilityFor(CapabilityIds.PHONE_CALL, "android_phone", callPerm))

        val declined = fullEvaluator.evaluate(
            CapabilityRequest(
                cmdId = "cmd-00000021",
                deviceKind = "android_phone",
                capability = CapabilityIds.PHONE_CALL,
                approval = ApprovalRecord("cmd-00000021", CapabilityIds.PHONE_CALL, approved = false, decidedAtMs = 900L),
                nowMs = 1_000L,
            ),
            callPerm,
        )
        assertTrue(declined is CapabilityDecision.Deny)
        assertEquals(DeviceErrorCodes.APPROVAL_DENIED, (declined as CapabilityDecision.Deny).code)

        val wrongCmd = fullEvaluator.evaluate(
            CapabilityRequest(
                cmdId = "cmd-00000022",
                deviceKind = "android_phone",
                capability = CapabilityIds.PHONE_CALL,
                approval = ApprovalRecord("cmd-00000021", CapabilityIds.PHONE_CALL, approved = true, decidedAtMs = 900L),
                nowMs = 1_000L,
            ),
            callPerm,
        )
        assertTrue(wrongCmd is CapabilityDecision.NeedsApproval)

        val expired = fullEvaluator.evaluate(
            CapabilityRequest(
                cmdId = "cmd-00000021",
                deviceKind = "android_phone",
                capability = CapabilityIds.PHONE_CALL,
                approval = ApprovalRecord("cmd-00000021", CapabilityIds.PHONE_CALL, approved = true, decidedAtMs = 1_000L),
                nowMs = 62_000L,
            ),
            callPerm,
        )
        assertTrue(expired is CapabilityDecision.NeedsApproval)

        val approved = fullEvaluator.evaluate(
            CapabilityRequest(
                cmdId = "cmd-00000021",
                deviceKind = "android_phone",
                capability = CapabilityIds.PHONE_CALL,
                approval = ApprovalRecord("cmd-00000021", CapabilityIds.PHONE_CALL, approved = true, decidedAtMs = 900L),
                nowMs = 1_000L,
            ),
            callPerm,
        )
        assertTrue(approved is CapabilityDecision.Allow)
    }

    @Test
    fun rejectsMalformedIdsDeviceKindMismatchesAndUnsafeParams() {
        val evaluator = CapabilityEvaluator(supportedOnDevice = phoneMvpCaps + CapabilityIds.TV_NAV)

        val badCmdId = evaluator.evaluate(
            CapabilityRequest(cmdId = "bad", deviceKind = "android_phone", capability = CapabilityIds.DEVICE_STATUS),
            PermissionSnapshot.EMPTY,
        )
        assertEquals(DeviceErrorCodes.INVALID_MESSAGE, (badCmdId as CapabilityDecision.Deny).code)

        val wrongKind = evaluator.evaluate(
            CapabilityRequest(cmdId = "cmd-00000030", deviceKind = "android_phone", capability = CapabilityIds.TV_NAV),
            PermissionSnapshot.EMPTY,
        )
        assertEquals(DeviceErrorCodes.CAPABILITY_DENIED, (wrongKind as CapabilityDecision.Deny).code)

        val shellInjection = evaluator.evaluate(
            CapabilityRequest(
                cmdId = "cmd-00000031",
                deviceKind = "android_phone",
                capability = CapabilityIds.APP_OPEN,
                params = buildJsonObject { put("app", "youtube; rm -rf /") },
            ),
            PermissionSnapshot.EMPTY,
        )
        assertEquals(DeviceErrorCodes.INVALID_MESSAGE, (shellInjection as CapabilityDecision.Deny).code)

        val secretSmuggle = evaluator.evaluate(
            CapabilityRequest(
                cmdId = "cmd-00000032",
                deviceKind = "android_phone",
                capability = CapabilityIds.DEVICE_STATUS,
                params = buildJsonObject { put("apiKey", "fake") },
            ),
            PermissionSnapshot.EMPTY,
        )
        assertEquals(DeviceErrorCodes.INVALID_MESSAGE, (secretSmuggle as CapabilityDecision.Deny).code)

        val badMedia = evaluator.evaluate(
            CapabilityRequest(
                cmdId = "cmd-00000033",
                deviceKind = "android_phone",
                capability = CapabilityIds.MEDIA_CONTROL,
                params = buildJsonObject { put("action", "eject") },
            ),
            PermissionSnapshot.EMPTY,
        )
        assertEquals(DeviceErrorCodes.INVALID_MESSAGE, (badMedia as CapabilityDecision.Deny).code)
    }

    @Test
    fun permissionStateTransitionsRejectSilentGrants() {
        assertEquals(
            PermissionState.DENIED,
            PermissionStateTransitions.transition(PermissionState.NOT_REQUESTED, PermissionState.GRANTED, fromExplicitOsOrUserEvent = false),
        )
        assertEquals(
            PermissionState.GRANTED,
            PermissionStateTransitions.transition(PermissionState.NOT_REQUESTED, PermissionState.GRANTED, fromExplicitOsOrUserEvent = true),
        )
        assertFalse(PermissionStateTransitions.canTransition(PermissionState.UNAVAILABLE, PermissionState.GRANTED))
        assertEquals(
            PermissionState.DENIED_PERMANENTLY,
            PermissionStateTransitions.transition(PermissionState.DENIED, PermissionState.DENIED_PERMANENTLY, fromExplicitOsOrUserEvent = true),
        )
        assertEquals(
            PermissionState.GRANTED,
            PermissionStateTransitions.transition(PermissionState.DENIED_PERMANENTLY, PermissionState.GRANTED, fromExplicitOsOrUserEvent = true),
        )
    }

    @Test
    fun guardedExecutorBlocksUnauthorizedRequestsAndRunsAllowedOnesOnce() = runTest {
        var invocations = 0
        val delegate = object : CapabilityExecutor {
            override val supportedCapabilities = phoneMvpCaps
            override suspend fun execute(capability: String, params: JsonObject): CapabilityResult {
                invocations += 1
                return CapabilityResult.Success(message = "ok:$capability")
            }
        }
        val guarded = GuardedCapabilityExecutor(
            evaluator = CapabilityEvaluator(supportedOnDevice = phoneMvpCaps),
            permissionsProvider = { PermissionSnapshot.EMPTY },
            delegate = delegate,
        )

        val blocked = guarded.execute(
            CapabilityRequest(cmdId = "cmd-00000040", deviceKind = "android_phone", capability = CapabilityIds.DEVICE_LOCATE),
        )
        assertTrue(blocked is CapabilityResult.Failure)
        assertEquals(0, invocations)

        val allowed = guarded.execute(
            CapabilityRequest(cmdId = "cmd-00000041", deviceKind = "android_phone", capability = CapabilityIds.DEVICE_STATUS),
        )
        assertTrue(allowed is CapabilityResult.Success)
        assertEquals(1, invocations)
    }

    @Test
    fun rejectsWrongApprovalCapabilityFutureZeroTimestampAndBlankDecidedBy() {
        val evaluator = CapabilityEvaluator(supportedOnDevice = setOf(CapabilityIds.PHONE_CALL), enforceMvpScope = false)
        val callPerm = PermissionSnapshot(mapOf("android.permission.CALL_PHONE" to PermissionState.GRANTED))

        val wrongCapability = evaluator.evaluate(
            CapabilityRequest(
                cmdId = "cmd-00000050",
                deviceKind = "android_phone",
                capability = CapabilityIds.PHONE_CALL,
                approval = ApprovalRecord("cmd-00000050", CapabilityIds.DEVICE_REBOOT, approved = true, decidedAtMs = 900L),
                nowMs = 1_000L,
            ),
            callPerm,
        )
        assertTrue(wrongCapability is CapabilityDecision.NeedsApproval)

        val futureDated = evaluator.evaluate(
            CapabilityRequest(
                cmdId = "cmd-00000051",
                deviceKind = "android_phone",
                capability = CapabilityIds.PHONE_CALL,
                approval = ApprovalRecord("cmd-00000051", CapabilityIds.PHONE_CALL, approved = true, decidedAtMs = 2_000L),
                nowMs = 1_000L,
            ),
            callPerm,
        )
        assertTrue(futureDated is CapabilityDecision.NeedsApproval)

        val zeroTimestamp = evaluator.evaluate(
            CapabilityRequest(
                cmdId = "cmd-00000052",
                deviceKind = "android_phone",
                capability = CapabilityIds.PHONE_CALL,
                approval = ApprovalRecord("cmd-00000052", CapabilityIds.PHONE_CALL, approved = true, decidedAtMs = 0L),
                nowMs = 1_000L,
            ),
            callPerm,
        )
        assertTrue(zeroTimestamp is CapabilityDecision.NeedsApproval)

        val blankDecidedBy = evaluator.evaluate(
            CapabilityRequest(
                cmdId = "cmd-00000053",
                deviceKind = "android_phone",
                capability = CapabilityIds.PHONE_CALL,
                approval = ApprovalRecord("cmd-00000053", CapabilityIds.PHONE_CALL, approved = true, decidedAtMs = 900L, decidedBy = "   "),
                nowMs = 1_000L,
            ),
            callPerm,
        )
        assertTrue(blankDecidedBy is CapabilityDecision.NeedsApproval)
    }

    @Test
    fun rejectsQuotesInvalidLocateModeExtraStatusParamAndPemInjection() {
        val evaluator = CapabilityEvaluator(supportedOnDevice = phoneMvpCaps)

        for (badApp in listOf("you'tube", "you\"tube")) {
            val res = evaluator.evaluate(
                CapabilityRequest(
                    cmdId = "cmd-00000060",
                    deviceKind = "android_phone",
                    capability = CapabilityIds.APP_OPEN,
                    params = buildJsonObject { put("app", badApp) },
                ),
                PermissionSnapshot.EMPTY,
            )
            assertEquals(DeviceErrorCodes.INVALID_MESSAGE, (res as CapabilityDecision.Deny).code)
        }

        val normalized = evaluator.evaluate(
            CapabilityRequest(
                cmdId = "cmd-00000061",
                deviceKind = "android_phone",
                capability = CapabilityIds.APP_OPEN,
                params = buildJsonObject { put("app", "  YouTube  ") },
            ),
            PermissionSnapshot.EMPTY,
        ) as CapabilityDecision.Allow
        assertEquals("YouTube", (normalized.params["app"] as kotlinx.serialization.json.JsonPrimitive).content)

        val badLocateMode = evaluator.evaluate(
            CapabilityRequest(
                cmdId = "cmd-00000062",
                deviceKind = "android_phone",
                capability = CapabilityIds.DEVICE_LOCATE,
                params = buildJsonObject { put("mode", "blink") },
            ),
            grantedVibrate,
        )
        assertEquals(DeviceErrorCodes.INVALID_MESSAGE, (badLocateMode as CapabilityDecision.Deny).code)

        val extraStatusParam = evaluator.evaluate(
            CapabilityRequest(
                cmdId = "cmd-00000063",
                deviceKind = "android_phone",
                capability = CapabilityIds.DEVICE_STATUS,
                params = buildJsonObject { put("extra", true) },
            ),
            PermissionSnapshot.EMPTY,
        )
        assertEquals(DeviceErrorCodes.INVALID_MESSAGE, (extraStatusParam as CapabilityDecision.Deny).code)

        val pemInjection = evaluator.evaluate(
            CapabilityRequest(
                cmdId = "cmd-00000064",
                deviceKind = "android_phone",
                capability = CapabilityIds.APP_OPEN,
                params = buildJsonObject { put("app", "-----BEGIN PRIVATE KEY-----") },
            ),
            PermissionSnapshot.EMPTY,
        )
        assertEquals(DeviceErrorCodes.INVALID_MESSAGE, (pemInjection as CapabilityDecision.Deny).code)
    }

    @Test
    fun preservesDeniedPermanentlyAndUnavailableOnUnauthorizedGrantAttempt() {
        assertEquals(
            PermissionState.DENIED_PERMANENTLY,
            PermissionStateTransitions.transition(
                PermissionState.DENIED_PERMANENTLY,
                PermissionState.GRANTED,
                fromExplicitOsOrUserEvent = false,
            ),
        )
        assertEquals(
            PermissionState.UNAVAILABLE,
            PermissionStateTransitions.transition(
                PermissionState.UNAVAILABLE,
                PermissionState.GRANTED,
                fromExplicitOsOrUserEvent = false,
            ),
        )
    }
}
