package com.nexus.companion.phone.capabilities

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MediaActionMapperTest {
    @Test
    fun mapsAllEightSupportedMediaActionsAndRejectsUnknown() {
        assertTrue(MediaActionMapper.map("play") is MediaActionMapper.Action.MediaKey)
        assertTrue(MediaActionMapper.map("pause") is MediaActionMapper.Action.MediaKey)
        assertTrue(MediaActionMapper.map("toggle") is MediaActionMapper.Action.MediaKey)
        assertTrue(MediaActionMapper.map("next") is MediaActionMapper.Action.MediaKey)
        assertTrue(MediaActionMapper.map("prev") is MediaActionMapper.Action.MediaKey)

        val up = MediaActionMapper.map("volume_up") as MediaActionMapper.Action.VolumeAdjust
        assertEquals(1, up.direction)
        val down = MediaActionMapper.map("volume_down") as MediaActionMapper.Action.VolumeAdjust
        assertEquals(-1, down.direction)
        val mute = MediaActionMapper.map("mute") as MediaActionMapper.Action.VolumeAdjust
        assertEquals(101, mute.direction)

        assertNull(MediaActionMapper.map("eject"))
        assertNull(MediaActionMapper.map(""))
        assertNull(MediaActionMapper.map("KEYCODE_POWER"))
    }
}
