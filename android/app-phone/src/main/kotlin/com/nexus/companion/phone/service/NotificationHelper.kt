package com.nexus.companion.phone.service

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import com.nexus.companion.core.network.ConnectionState
import com.nexus.companion.phone.MainActivity
import com.nexus.companion.phone.R

/** Creates notification channels and builds immutable-PendingIntent notifications for CompanionService. */
class NotificationHelper(
    private val context: Context,
) {
    private val notificationManager: NotificationManager by lazy {
        context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    }

    fun ensureChannels() {
        val statusChannel = NotificationChannel(
            CHANNEL_STATUS,
            context.getString(R.string.notif_channel_status_name),
            NotificationManager.IMPORTANCE_LOW,
        ).apply {
            description = context.getString(R.string.notif_channel_status_desc)
            setShowBadge(false)
        }
        val alertsChannel = NotificationChannel(
            CHANNEL_ALERTS,
            context.getString(R.string.notif_channel_alerts_name),
            NotificationManager.IMPORTANCE_HIGH,
        ).apply {
            description = context.getString(R.string.notif_channel_alerts_desc)
        }
        notificationManager.createNotificationChannel(statusChannel)
        notificationManager.createNotificationChannel(alertsChannel)
    }

    fun buildStatusNotification(state: ConnectionState): Notification {
        val contentText = when (state) {
            ConnectionState.Disconnected -> context.getString(R.string.notif_status_disconnected)
            is ConnectionState.Connecting -> context.getString(R.string.notif_status_connecting)
            is ConnectionState.Authenticating -> context.getString(R.string.notif_status_authenticating)
            is ConnectionState.Connected -> context.getString(R.string.notif_status_connected, state.endpoint.host)
            is ConnectionState.Reconnecting -> context.getString(R.string.notif_status_reconnecting, state.attempt)
            is ConnectionState.Error -> context.getString(R.string.notif_status_error, state.code)
        }
        val openIntent = PendingIntent.getActivity(
            context,
            REQ_OPEN_APP,
            Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val disconnectIntent = PendingIntent.getService(
            context,
            REQ_DISCONNECT,
            Intent(context, CompanionService::class.java).setAction(CompanionService.ACTION_DISCONNECT),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        return NotificationCompat.Builder(context, CHANNEL_STATUS)
            .setSmallIcon(android.R.drawable.stat_notify_sync)
            .setContentTitle(context.getString(R.string.app_name))
            .setContentText(contentText)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(openIntent)
            .addAction(0, context.getString(R.string.notif_action_disconnect), disconnectIntent)
            .build()
    }

    fun updateStatus(state: ConnectionState) {
        notificationManager.notify(NOTIF_ID_STATUS, buildStatusNotification(state))
    }

    fun buildLocateAlertNotification(): Notification {
        val stopIntent = PendingIntent.getService(
            context,
            REQ_STOP_LOCATE,
            Intent(context, CompanionService::class.java).setAction(CompanionService.ACTION_STOP_LOCATE),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        return NotificationCompat.Builder(context, CHANNEL_ALERTS)
            .setSmallIcon(android.R.drawable.ic_dialog_alert)
            .setContentTitle(context.getString(R.string.notif_locate_title))
            .setContentText(context.getString(R.string.notif_locate_body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(stopIntent)
            .addAction(0, context.getString(R.string.notif_action_stop_locate), stopIntent)
            .build()
    }

    fun notifyLocateActive() {
        notificationManager.notify(NOTIF_ID_LOCATE, buildLocateAlertNotification())
    }

    fun clearLocateAlert() {
        notificationManager.cancel(NOTIF_ID_LOCATE)
    }

    fun notifyPromptAction(notificationId: Int, title: String, body: String, targetIntent: Intent) {
        val tapIntent = PendingIntent.getActivity(
            context,
            notificationId,
            targetIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val notification = NotificationCompat.Builder(context, CHANNEL_ALERTS)
            .setSmallIcon(android.R.drawable.ic_dialog_info)
            .setContentTitle(title)
            .setContentText(body)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(tapIntent)
            .build()
        notificationManager.notify(notificationId, notification)
    }

    companion object {
        const val CHANNEL_STATUS = "nexus_companion_status"
        const val CHANNEL_ALERTS = "nexus_companion_alerts"
        const val NOTIF_ID_STATUS = 4101
        const val NOTIF_ID_LOCATE = 4102
        const val NOTIF_ID_APP_LAUNCH_PROMPT = 4103

        private const val REQ_OPEN_APP = 100
        private const val REQ_DISCONNECT = 101
        private const val REQ_STOP_LOCATE = 102
    }
}
