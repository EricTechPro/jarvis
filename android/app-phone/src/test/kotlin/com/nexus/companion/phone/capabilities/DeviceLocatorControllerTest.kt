package com.nexus.companion.phone.capabilities

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class DeviceLocatorControllerTest {
    private class FakeLocateHardware : LocateHardware {
        var ringStarts = 0
        var vibrateStarts = 0
        var stops = 0

        override fun startRing() { ringStarts += 1 }
        override fun startVibrate() { vibrateStarts += 1 }
        override fun stopAll() { stops += 1 }
    }

    @Test
    fun autoStopsAfter15SecondsAndCleansUpHardware() = runTest {
        val hw = FakeLocateHardware()
        val controller = LocateController(hw, scope = this, autoStopMs = LocateController.AUTO_STOP_MS)

        assertTrue(controller.start("cmd-00000001", "both"))
        runCurrent()
        assertTrue(controller.isActive.value)
        assertEquals(1, hw.ringStarts)
        assertEquals(1, hw.vibrateStarts)

        advanceTimeBy(14_999L)
        runCurrent()
        assertTrue(controller.isActive.value)

        advanceTimeBy(1L)
        runCurrent()
        assertFalse(controller.isActive.value)
        assertTrue(hw.stops >= 1)
    }

    @Test
    fun supportsScopedCancellationAndRejectsInvalidMode() = runTest {
        val hw = FakeLocateHardware()
        val controller = LocateController(hw, scope = this, autoStopMs = 15_000L)

        assertFalse(controller.start("cmd-00000002", "blink"))
        assertFalse(controller.isActive.value)

        assertTrue(controller.start("cmd-00000002", "vibrate"))
        runCurrent()
        assertTrue(controller.isActive.value)

        assertFalse(controller.stop("cmd-different"))
        assertTrue(controller.isActive.value)

        assertTrue(controller.stop("cmd-00000002"))
        runCurrent()
        assertFalse(controller.isActive.value)
        assertEquals(0, hw.ringStarts)
        assertEquals(1, hw.vibrateStarts)
        assertTrue(hw.stops >= 1)
    }
}
