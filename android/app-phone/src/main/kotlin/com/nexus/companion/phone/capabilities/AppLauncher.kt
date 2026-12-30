package com.nexus.companion.phone.capabilities

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.os.Build
import com.nexus.companion.core.capabilities.CapabilityResult
import com.nexus.companion.core.protocol.DeviceErrorCodes
import com.nexus.companion.core.protocol.ProtocolConstants
import com.nexus.companion.phone.service.NotificationHelper

/** Pure JVM resolver mapping approved friendly app names or validated package IDs (aligned with device-adapters.mjs). */
object PhoneAppNameResolver {
    private val PACKAGE_ID_REGEX = Regex("^[a-zA-Z][a-zA-Z0-9_]*(?:\\.[a-zA-Z0-9_]+)+$")
    private val UNSAFE_CHARS_REGEX = Regex("[;&|`$<>\\\\'\"]")

    val KNOWN_PHONE_APPS: Map<String, String> = mapOf(
        "youtube" to "com.google.android.youtube",
        "netflix" to "com.netflix.ninja",
        "prime video" to "com.amazon.amazonvideo.livingroom",
        "sonyliv" to "com.sonyliv",
        "jiocinema" to "com.jio.media.ondemand",
        "hotstar" to "in.startv.hotstar",
        "spotify" to "com.spotify.music",
        "chrome" to "com.android.chrome",
        "settings" to "com.android.settings",
        "maps" to "com.google.android.apps.maps",
    )

    sealed interface Resolution {
        data class Ok(val packageName: String, val displayLabel: String) : Resolution
        data class Invalid(val message: String) : Resolution
    }

    fun resolve(rawApp: String): Resolution {
        val trimmed = rawApp.trim()
        if (trimmed.isEmpty() ||
            trimmed.length > 100 ||
            ProtocolConstants.CONTROL_CHAR_REGEX.containsMatchIn(trimmed) ||
            UNSAFE_CHARS_REGEX.containsMatchIn(trimmed)
        ) {
            return Resolution.Invalid("Invalid app name or package ID.")
        }
        val known = KNOWN_PHONE_APPS[trimmed.lowercase()]
        if (known != null) return Resolution.Ok(known, trimmed)
        if (PACKAGE_ID_REGEX.matches(trimmed)) return Resolution.Ok(trimmed, trimmed)
        return Resolution.Invalid("Unknown or invalid app package \"$trimmed\".")
    }
}

/**
 * Launches only validated, launchable installed Android apps.
 * Handles Android 14/15 background activity launch (BAL) restrictions honestly by posting a user-tap notification.
 */
class AppLauncher(
    private val context: Context,
    private val notifications: NotificationHelper,
    private val isAppInForeground: () -> Boolean,
) {
    fun launch(rawApp: String): CapabilityResult {
        val resolved = when (val r = PhoneAppNameResolver.resolve(rawApp)) {
            is PhoneAppNameResolver.Resolution.Invalid ->
                return CapabilityResult.Failure(DeviceErrorCodes.INVALID_MESSAGE, r.message)
            is PhoneAppNameResolver.Resolution.Ok -> r
        }

        val launchIntent = context.packageManager.getLaunchIntentForPackage(resolved.packageName)
            ?: return CapabilityResult.Failure(
                DeviceErrorCodes.CAPABILITY_DENIED,
                "App \"${resolved.displayLabel}\" is not installed or has no launchable activity.",
            )
        launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

        val balRestricted = Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE && !isAppInForeground()
        if (balRestricted) {
            notifications.notifyPromptAction(
                notificationId = NotificationHelper.NOTIF_ID_APP_LAUNCH_PROMPT,
                title = "Open ${resolved.displayLabel}",
                body = "Tap to open ${resolved.displayLabel} (Android restricts background app launch).",
                targetIntent = launchIntent,
            )
            return CapabilityResult.Success(
                status = "prompted",
                message = "Posted tap notification to open ${resolved.displayLabel} due to Android background launch restrictions.",
            )
        }

        return try {
            context.startActivity(launchIntent)
            CapabilityResult.Success(
                status = "done",
                message = "Opened ${resolved.displayLabel}.",
            )
        } catch (_: SecurityException) {
            notifications.notifyPromptAction(
                notificationId = NotificationHelper.NOTIF_ID_APP_LAUNCH_PROMPT,
                title = "Open ${resolved.displayLabel}",
                body = "Tap to open ${resolved.displayLabel}.",
                targetIntent = launchIntent,
            )
            CapabilityResult.Success(
                status = "prompted",
                message = "Posted tap notification to open ${resolved.displayLabel}.",
            )
        } catch (_: ActivityNotFoundException) {
            CapabilityResult.Failure(
                DeviceErrorCodes.CAPABILITY_DENIED,
                "No activity found to launch \"${resolved.displayLabel}\".",
            )
        }
    }
}
