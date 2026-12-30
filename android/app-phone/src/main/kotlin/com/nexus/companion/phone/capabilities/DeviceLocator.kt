package com.nexus.companion.phone.capabilities

import android.content.Context
import android.media.AudioAttributes
import android.media.Ringtone
import android.media.RingtoneManager
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import com.nexus.companion.phone.service.NotificationHelper
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/** Platform-agnostic alarm/vibration backend so [LocateController] can be unit tested cleanly on JVM. */
interface LocateHardware {
    fun startRing()
    fun startVibrate()
    fun stopAll()
}

/**
 * Bounded 15-second locate alert controller with auto-stop, explicit stop, and cmdId-scoped cancellation.
 * Safe for repeated starts and guaranteed cleanup inside `finally`.
 */
class LocateController(
    private val hardware: LocateHardware,
    private val scope: CoroutineScope,
    private val autoStopMs: Long = AUTO_STOP_MS,
) {
    private val _isActive = MutableStateFlow(false)
    val isActive: StateFlow<Boolean> = _isActive.asStateFlow()

    private val lock = Any()
    private var activeJob: Job? = null
    private var activeCmdId: String? = null

    fun start(cmdId: String?, mode: String): Boolean {
        val normalizedMode = mode.trim().lowercase()
        if (normalizedMode !in VALID_MODES) return false

        synchronized(lock) {
            stopLocked()
            activeCmdId = cmdId
            _isActive.value = true
            val job = scope.launch {
                try {
                    if (normalizedMode == "ring" || normalizedMode == "both") {
                        hardware.startRing()
                    }
                    if (normalizedMode == "vibrate" || normalizedMode == "both") {
                        hardware.startVibrate()
                    }
                    delay(autoStopMs)
                } catch (_: CancellationException) {
                    // Explicit stop or CancelEnvelope.
                } finally {
                    hardware.stopAll()
                    synchronized(lock) {
                        if (activeCmdId == cmdId) {
                            activeCmdId = null
                            activeJob = null
                            _isActive.value = false
                        }
                    }
                }
            }
            activeJob = job
        }
        return true
    }

    /** Stops the locate alert immediately (optionally scoped to a specific [cmdId]). */
    fun stop(cmdId: String? = null): Boolean {
        synchronized(lock) {
            if (cmdId != null && activeCmdId != cmdId) return false
            return stopLocked()
        }
    }

    private fun stopLocked(): Boolean {
        val hadActive = activeJob != null || _isActive.value
        activeJob?.cancel()
        activeJob = null
        activeCmdId = null
        _isActive.value = false
        hardware.stopAll()
        return hadActive
    }

    companion object {
        const val AUTO_STOP_MS = 15_000L
        val VALID_MODES: Set<String> = setOf("ring", "vibrate", "both")
    }
}

/** Android implementation using alarm-stream [Ringtone] and [VibrationEffect] waveform with safe cleanup. */
class AndroidLocateHardware(
    private val context: Context,
    private val notifications: NotificationHelper,
) : LocateHardware {
    @Volatile
    private var activeRingtone: Ringtone? = null

    private fun vibrator(): Vibrator? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        (context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager)?.defaultVibrator
    } else {
        @Suppress("DEPRECATION")
        context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
    }

    override fun startRing() {
        stopRing()
        try {
            val uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
                ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
            val ringtone = uri?.let { RingtoneManager.getRingtone(context, it) } ?: return
            ringtone.audioAttributes = AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_ALARM)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build()
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                ringtone.isLooping = true
            }
            activeRingtone = ringtone
            ringtone.play()
            notifications.notifyLocateActive()
        } catch (_: Exception) {
            // Best-effort: vibration and notification still proceed if ringtone fails.
        }
    }

    override fun startVibrate() {
        try {
            val vib = vibrator() ?: return
            if (!vib.hasVibrator()) return
            val timings = longArrayOf(0L, 400L, 300L, 400L)
            vib.vibrate(VibrationEffect.createWaveform(timings, 0))
            notifications.notifyLocateActive()
        } catch (_: SecurityException) {
            // VIBRATE permission denied or restricted by OS.
        }
    }

    override fun stopAll() {
        stopRing()
        try {
            vibrator()?.cancel()
        } catch (_: Exception) {
            // Safe cleanup.
        }
        notifications.clearLocateAlert()
    }

    private fun stopRing() {
        val r = activeRingtone
        activeRingtone = null
        try {
            r?.stop()
        } catch (_: Exception) {
            // Safe cleanup.
        }
    }
}

class DeviceLocator(
    context: Context,
    notifications: NotificationHelper,
    scope: CoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate),
) {
    private val controller = LocateController(
        hardware = AndroidLocateHardware(context, notifications),
        scope = scope,
    )

    val isActive: StateFlow<Boolean> = controller.isActive

    fun start(cmdId: String?, mode: String): Boolean = controller.start(cmdId, mode)

    fun stop(cmdId: String? = null): Boolean = controller.stop(cmdId)
}
