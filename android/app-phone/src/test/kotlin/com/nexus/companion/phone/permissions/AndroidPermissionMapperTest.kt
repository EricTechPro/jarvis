package com.nexus.companion.phone.permissions

import com.nexus.companion.core.capabilities.PermissionState
import org.junit.Assert.assertEquals
import org.junit.Test

class AndroidPermissionMapperTest {
    @Test
    fun mapsNotRequestedDeniedPermanentlyDeniedAndGrantedStates() {
        assertEquals(
            PermissionState.NOT_REQUESTED,
            AndroidPermissionMapper.resolveRuntimePermission(
                granted = false,
                wasRequestedBefore = false,
                shouldShowRationale = false,
                previousState = PermissionState.NOT_REQUESTED,
            ),
        )
        assertEquals(
            PermissionState.DENIED,
            AndroidPermissionMapper.resolveRuntimePermission(
                granted = false,
                wasRequestedBefore = true,
                shouldShowRationale = true,
                previousState = PermissionState.NOT_REQUESTED,
            ),
        )
        assertEquals(
            PermissionState.DENIED_PERMANENTLY,
            AndroidPermissionMapper.resolveRuntimePermission(
                granted = false,
                wasRequestedBefore = true,
                shouldShowRationale = false,
                previousState = PermissionState.DENIED,
            ),
        )
        assertEquals(
            PermissionState.GRANTED,
            AndroidPermissionMapper.resolveRuntimePermission(
                granted = true,
                wasRequestedBefore = true,
                shouldShowRationale = false,
                previousState = PermissionState.DENIED_PERMANENTLY,
            ),
        )
        // UNAVAILABLE cannot silently jump to GRANTED even on an OS-reported flag.
        assertEquals(
            PermissionState.UNAVAILABLE,
            AndroidPermissionMapper.resolveRuntimePermission(
                granted = true,
                wasRequestedBefore = true,
                shouldShowRationale = false,
                previousState = PermissionState.UNAVAILABLE,
            ),
        )
    }
}
