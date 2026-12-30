package com.nexus.companion.phone.capabilities

import android.content.Context
import android.media.AudioManager
import android.os.SystemClock
import android.view.KeyEvent
import com.nexus.companion.core.capabilities.CapabilityResult
import com.nexus.companion.core.protocol.DeviceErrorCodes

/** Pure JVM mapping for predefined media.control actions (no arbitrary keycodes). */
object MediaActionMapper {
    sealed interface Action {
        data class MediaKey(val name: String, val keyCode: Int) : Action
        data class VolumeAdjust(val name: String, val direction: Int) : Action
    }

    // Android framework KeyEvent / AudioManager integer constants duplicated as pure ints for JVM testing.
    private const val KEYCODE_MEDIA_PLAY = 126
    private const val KEYCODE_MEDIA_PAUSE = 127
    private const val KEYCODE_MEDIA_PLAY_PAUSE = 85
    private const val KEYCODE_MEDIA_NEXT = 87
    private const val KEYCODE_MEDIA_PREVIOUS = 88
    private const val ADJUST_RAISE = 1
    private const val ADJUST_LOWER = -1
    private const val ADJUST_TOGGLE_MUTE = 101

    fun map(rawAction: String): Action? = when (rawAction.trim().lowercase()) {
        "play" -> Action.MediaKey("play", KEYCODE_MEDIA_PLAY)
        "pause" -> Action.MediaKey("pause", KEYCODE_MEDIA_PAUSE)
        "toggle" -> Action.MediaKey("toggle", KEYCODE_MEDIA_PLAY_PAUSE)
        "next" -> Action.MediaKey("next", KEYCODE_MEDIA_NEXT)
        "prev" -> Action.MediaKey("prev", KEYCODE_MEDIA_PREVIOUS)
        "volume_up" -> Action.VolumeAdjust("volume_up", ADJUST_RAISE)
        "volume_down" -> Action.VolumeAdjust("volume_down", ADJUST_LOWER)
        "mute" -> Action.VolumeAdjust("mute", ADJUST_TOGGLE_MUTE)
        else -> null
    }
}

/** Dispatches predefined media playback and volume controls without AccessibilityService. */
class MediaController(
    private val context: Context,
) {
    private val audioManager: AudioManager?
        get() = context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager

    fun execute(rawAction: String): CapabilityResult {
        val action = MediaActionMapper.map(rawAction)
            ?: return CapabilityResult.Failure(
                DeviceErrorCodes.INVALID_MESSAGE,
                "Unsupported media action \"$rawAction\".",
            )
        val am = audioManager
            ?: return CapabilityResult.Failure(
                DeviceErrorCodes.UNSUPPORTED_PRIVILEGE,
                "AudioManager is unavailable on this device.",
            )

        return try {
            when (action) {
                is MediaActionMapper.Action.MediaKey -> {
                    val eventTime = SystemClock.uptimeMillis()
                    am.dispatchMediaKeyEvent(KeyEvent(eventTime, eventTime, KeyEvent.ACTION_DOWN, action.keyCode, 0))
                    am.dispatchMediaKeyEvent(KeyEvent(eventTime, eventTime, KeyEvent.ACTION_UP, action.keyCode, 0))
                    CapabilityResult.Success(
                        status = "done",
                        message = "Dispatched media ${action.name} event.",
                    )
                }
                is MediaActionMapper.Action.VolumeAdjust -> {
                    am.adjustStreamVolume(AudioManager.STREAM_MUSIC, action.direction, 0)
                    CapabilityResult.Success(
                        status = "done",
                        message = "Applied media ${action.name} control.",
                    )
                }
            }
        } catch (_: SecurityException) {
            CapabilityResult.Failure(
                DeviceErrorCodes.CAPABILITY_DENIED,
                "System policy (such as Do Not Disturb) blocked media action \"${rawAction}\".",
            )
        }
    }
}
