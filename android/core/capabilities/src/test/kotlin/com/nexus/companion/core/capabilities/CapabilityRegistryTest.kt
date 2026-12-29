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
}
