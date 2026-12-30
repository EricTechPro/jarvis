package com.nexus.companion.phone.permissions

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import com.nexus.companion.core.capabilities.PermissionSnapshot
import com.nexus.companion.core.capabilities.PermissionState
import com.nexus.companion.core.capabilities.PermissionStateTransitions

/**
 * Pure mapper converting OS check/rationale flags and persisted "requested once" metadata
 * into explicit [PermissionState] values via [PermissionStateTransitions].
 */
object AndroidPermissionMapper {
    fun resolveRuntimePermission(
        granted: Boolean,
        wasRequestedBefore: Boolean,
        shouldShowRationale: Boolean,
        previousState: PermissionState = PermissionState.NOT_REQUESTED,
    ): PermissionState {
        val reported = when {
            granted -> PermissionState.GRANTED
            !wasRequestedBefore -> PermissionState.NOT_REQUESTED
            shouldShowRationale -> PermissionState.DENIED
            else -> PermissionState.DENIED_PERMANENTLY
        }
        return PermissionStateTransitions.transition(
            from = previousState,
            to = reported,
            fromExplicitOsOrUserEvent = true,
        )
    }
}

/**
 * Tracks minimal Android runtime permission state without ever silently granting or auto-prompting.
 * Stores only boolean "requested_once" flags (never credentials or personal data).
 */
class AndroidPermissionManager(
    private val context: Context,
) {
    private val prefs by lazy {
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    }

    fun notificationPermissionState(activity: Activity? = null): PermissionState {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            return PermissionState.NOT_REQUIRED
        }
        val granted = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.POST_NOTIFICATIONS,
        ) == PackageManager.PERMISSION_GRANTED
        val requestedBefore = prefs.getBoolean(keyRequested(Manifest.permission.POST_NOTIFICATIONS), false)
        val shouldShowRationale = activity?.let {
            ActivityCompat.shouldShowRequestPermissionRationale(it, Manifest.permission.POST_NOTIFICATIONS)
        } ?: false
        val previous = loadLastState(Manifest.permission.POST_NOTIFICATIONS)
        val resolved = AndroidPermissionMapper.resolveRuntimePermission(
            granted = granted,
            wasRequestedBefore = requestedBefore,
            shouldShowRationale = shouldShowRationale,
            previousState = previous,
        )
        saveLastState(Manifest.permission.POST_NOTIFICATIONS, resolved)
        return resolved
    }

    fun markRequested(permission: String) {
        prefs.edit().putBoolean(keyRequested(permission), true).apply()
    }

    fun recordRuntimeResult(permission: String, granted: Boolean, shouldShowRationale: Boolean): PermissionState {
        markRequested(permission)
        val previous = loadLastState(permission)
        val next = AndroidPermissionMapper.resolveRuntimePermission(
            granted = granted,
            wasRequestedBefore = true,
            shouldShowRationale = shouldShowRationale,
            previousState = previous,
        )
        saveLastState(permission, next)
        return next
    }

    /** Produces the live [PermissionSnapshot] consumed by [com.nexus.companion.core.capabilities.CapabilityEvaluator]. */
    fun buildSnapshot(activity: Activity? = null): PermissionSnapshot {
        val vibrateGranted = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.VIBRATE,
        ) == PackageManager.PERMISSION_GRANTED
        val states = mutableMapOf(
            Manifest.permission.VIBRATE to if (vibrateGranted) PermissionState.GRANTED else PermissionState.DENIED,
            Manifest.permission.POST_NOTIFICATIONS to notificationPermissionState(activity),
        )
        return PermissionSnapshot(states)
    }

    fun createAppSettingsIntent(): Intent = Intent(
        Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
        Uri.fromParts("package", context.packageName, null),
    ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

    private fun loadLastState(permission: String): PermissionState {
        val name = prefs.getString(keyState(permission), null) ?: return PermissionState.NOT_REQUESTED
        return try {
            PermissionState.valueOf(name)
        } catch (_: IllegalArgumentException) {
            PermissionState.NOT_REQUESTED
        }
    }

    private fun saveLastState(permission: String, state: PermissionState) {
        prefs.edit().putString(keyState(permission), state.name).apply()
    }

    private fun keyRequested(permission: String) = "req_once:$permission"
    private fun keyState(permission: String) = "last_state:$permission"

    private companion object {
        const val PREFS_NAME = "nexus_permission_flags"
    }
}
