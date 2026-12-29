package com.nexus.companion.core.network

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ReconnectPolicyTest {
    @Test
    fun backoffScheduleFollowsExpectedProgressionAndCaps() {
        assertEquals(1_000L, ReconnectPolicy.delayMsForAttempt(0))
        assertEquals(1_000L, ReconnectPolicy.delayMsForAttempt(1))
        assertEquals(2_000L, ReconnectPolicy.delayMsForAttempt(2))
        assertEquals(5_000L, ReconnectPolicy.delayMsForAttempt(3))
        assertEquals(15_000L, ReconnectPolicy.delayMsForAttempt(4))
        assertEquals(30_000L, ReconnectPolicy.delayMsForAttempt(5))
        assertEquals(30_000L, ReconnectPolicy.delayMsForAttempt(20))
    }

    @Test
    fun heartbeatTimeoutDetectsSilence() {
        assertFalse(HeartbeatPolicy.isTimedOut(lastSeenMs = 10_000L, nowMs = 45_000L))
        assertTrue(HeartbeatPolicy.isTimedOut(lastSeenMs = 10_000L, nowMs = 45_001L))
    }

    @Test
    fun validatesNexusEndpointBounds() {
        assertTrue(NexusEndpoint(host = "192.168.29.10", port = 48731).isValid())
        assertTrue(
            NexusEndpoint(
                host = "192.168.29.10",
                port = 48731,
                hostCertFingerprint = "a".repeat(64),
            ).isValid(),
        )
        assertFalse(NexusEndpoint(host = "  ", port = 48731).isValid())
        assertFalse(NexusEndpoint(host = "192.168.29.10", port = 0).isValid())
        assertFalse(NexusEndpoint(host = "192.168.29.10/bad", port = 48731).isValid())
        assertFalse(NexusEndpoint(host = "192.168.29.10", port = 48731, hostCertFingerprint = "bad").isValid())
    }
}
