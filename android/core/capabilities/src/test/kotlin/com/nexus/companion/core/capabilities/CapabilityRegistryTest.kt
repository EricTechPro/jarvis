package com.nexus.companion.core.capabilities

import com.nexus.companion.core.protocol.CapabilityIds
import com.nexus.companion.core.protocol.DeviceErrorCodes
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class CapabilityRegistryTest {
    @Test
    fun registryMatchesProtocolCapabilitiesExactly() {
        assertEquals(CapabilityIds.ALL, CapabilityRegistry.all().map { it.id }.toSet())
    }

    @Test
    fun policyLevelsMatchApprovedHostPolicy() {
        assertEquals(PolicyLevel.SAFE, CapabilityRegistry.policyFor(CapabilityIds.DEVICE_STATUS))
        assertEquals(PolicyLevel.SAFE, CapabilityRegistry.policyFor(CapabilityIds.TV_NAV))
        assertEquals(PolicyLevel.ASK, CapabilityRegistry.policyFor(CapabilityIds.PHONE_CALL))
        assertEquals(PolicyLevel.ASK, CapabilityRegistry.policyFor(CapabilityIds.TV_POWER_OFF))
        assertEquals(PolicyLevel.ASK, CapabilityRegistry.policyFor(CapabilityIds.FILE_TRANSFER))
        assertEquals(PolicyLevel.ASK, CapabilityRegistry.policyFor(CapabilityIds.SCREEN_MIRROR))
        assertEquals(PolicyLevel.ASK, CapabilityRegistry.policyFor(CapabilityIds.DEVICE_REBOOT))
        assertEquals(PolicyLevel.BLOCK, CapabilityRegistry.policyFor("shell.exec"))
        assertFalse(CapabilityRegistry.isKnown("adb.shell"))
    }

    @Test
    fun unsupportedOperationErrorUsesExpectedCode() {
        val err = UnsupportedOperationError(
            capability = CapabilityIds.DEVICE_REBOOT,
            message = "Unrooted companion apps cannot reboot Android.",
        )
        assertEquals(DeviceErrorCodes.UNSUPPORTED_PRIVILEGE, err.code)
        assertTrue(err.message.contains("reboot"))
    }

    @Test
    fun deviceKindAndMvpFilteringReflectApprovedScope() {
        val phoneMvp = CapabilityRegistry.mvpForDeviceKind("android_phone").map { it.id }.toSet()
        assertEquals(
            setOf(
                CapabilityIds.DEVICE_STATUS,
                CapabilityIds.DEVICE_LOCATE,
                CapabilityIds.MEDIA_CONTROL,
                CapabilityIds.APP_OPEN,
            ),
            phoneMvp,
        )
        assertTrue(CapabilityRegistry.specFor(CapabilityIds.DEVICE_REBOOT)?.riskLevel == CapabilityRiskLevel.CRITICAL)
        assertTrue(CapabilityRegistry.specFor(CapabilityIds.PHONE_CALL)?.requiresUserApproval == true)
        assertFalse(CapabilityRegistry.forDeviceKind("android_phone").any { it.id == CapabilityIds.TV_NAV })
        assertTrue(CapabilityRegistry.forDeviceKind("android_tv").any { it.id == CapabilityIds.TV_NAV })
        assertTrue(CapabilityRegistry.all().all { it.description.isNotBlank() })
    }
}
