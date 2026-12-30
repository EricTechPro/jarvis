package com.nexus.companion.phone.service

import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.os.Build
import android.os.IBinder
import com.nexus.companion.core.crypto.SealedPayload
import com.nexus.companion.core.network.ConnectionState
import com.nexus.companion.core.network.NexusEndpoint
import com.nexus.companion.core.network.OkHttpDeviceTransport
import com.nexus.companion.core.store.PairingMetadata
import com.nexus.companion.phone.NexusCompanionApp
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

/**
 * Android 15 `connectedDevice` foreground service managing the pinned WSS companion session.
 * Never exported; started only when paired and explicitly requested from the foreground UI.
 */
class CompanionService : Service() {
    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private lateinit var app: NexusCompanionApp
    private lateinit var notifications: NotificationHelper
    private var connectivityManager: ConnectivityManager? = null
    private var networkCallback: ConnectivityManager.NetworkCallback? = null

    private var transport: OkHttpDeviceTransport? = null
    private var dispatcher: CommandDispatchController? = null
    private var stateCollectorJob: Job? = null
    private var envelopeCollectorJob: Job? = null
    private var activeMetadata: PairingMetadata? = null

    override fun onCreate() {
        super.onCreate()
        app = application as NexusCompanionApp
        notifications = app.notificationHelper
        notifications.ensureChannels()
        connectivityManager = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
        registerNetworkCallback()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_DISCONNECT -> {
                stopAndDisconnect("user_disconnect")
                return START_NOT_STICKY
            }
            ACTION_STOP_LOCATE -> {
                app.onStopLocateRequested()
                notifications.clearLocateAlert()
                return START_NOT_STICKY
            }
            ACTION_CONNECT, null -> {
                enterForeground(ConnectionState.Connecting(NexusEndpoint(host = "localhost")))
                serviceScope.launch { startSession() }
            }
        }
        return START_NOT_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onDestroy() {
        unregisterNetworkCallback()
        teardownConnection()
        serviceScope.cancel()
        super.onDestroy()
    }

    private suspend fun startSession() {
        val meta = app.store.pairingMetadata.first()
        val lastHost = meta?.lastHost
        if (meta == null || meta.pairingStatus != PairingMetadata.STATUS_PAIRED || lastHost.isNullOrBlank()) {
            app.publishConnectionState(ConnectionState.Disconnected)
            stopAndDisconnect("not_paired")
            return
        }
        val settings = app.store.settings.first()
        activeMetadata = meta
        val previous = transport
        envelopeCollectorJob?.cancel()
        envelopeCollectorJob = null
        stateCollectorJob?.cancel()
        stateCollectorJob = null
        dispatcher?.cancelAll()
        dispatcher = null
        transport = null
        previous?.disconnect("reconnect_reset")

        val createdTransport = OkHttpDeviceTransport(
            deviceId = meta.deviceId,
            tokenProvider = { readUnsealedDeviceToken() },
            autoReconnect = settings.autoReconnect,
            onRevoked = {
                app.store.updatePairingStatus(PairingMetadata.STATUS_REVOKED)
                app.store.clearPairing()
                app.secretBox.deleteKey()
                notifications.clearLocateAlert()
                stopAndDisconnect("revoked")
            },
            scope = serviceScope,
        )
        val createdDispatcher = CommandDispatchController(
            deviceId = meta.deviceId,
            guardedExecutor = app.guardedExecutor,
            sendResponse = { resp -> createdTransport.send(resp) },
            onCancelLocate = { _ -> app.onStopLocateRequested() },
            scope = serviceScope,
        )
        transport = createdTransport
        dispatcher = createdDispatcher

        stateCollectorJob = serviceScope.launch {
            createdTransport.state.collect { st ->
                app.publishConnectionState(st)
                notifications.updateStatus(st)
            }
        }
        envelopeCollectorJob = serviceScope.launch {
            createdTransport.incomingEnvelopes.collect { env ->
                createdDispatcher.handleEnvelope(env)
            }
        }

        val endpoint = NexusEndpoint(
            host = lastHost,
            port = meta.lastPort,
            hostCertFingerprint = meta.hostCertFingerprint,
        )
        createdTransport.connect(endpoint)
    }

    private suspend fun readUnsealedDeviceToken(): String? {
        val compact = app.store.sealedCredential.first() ?: return null
        return try {
            val sealed = SealedPayload.decodeCompact(compact)
            app.secretBox.decrypt(sealed).toString(Charsets.UTF_8)
        } catch (_: Exception) {
            null
        }
    }

    private fun enterForeground(initialState: ConnectionState) {
        val notification = notifications.buildStatusNotification(initialState)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                NotificationHelper.NOTIF_ID_STATUS,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE,
            )
        } else {
            startForeground(NotificationHelper.NOTIF_ID_STATUS, notification)
        }
    }

    private fun teardownConnection() {
        envelopeCollectorJob?.cancel()
        envelopeCollectorJob = null
        stateCollectorJob?.cancel()
        stateCollectorJob = null
        dispatcher?.cancelAll()
        dispatcher = null
        val old = transport
        transport = null
        if (old != null) {
            serviceScope.launch { old.disconnect("service_teardown") }
        }
    }

    private fun stopAndDisconnect(reason: String) {
        dispatcher?.cancelAll()
        val old = transport
        transport = null
        serviceScope.launch {
            old?.disconnect(reason)
            app.publishConnectionState(ConnectionState.Disconnected)
        }
        app.onStopLocateRequested()
        notifications.clearLocateAlert()
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun registerNetworkCallback() {
        val cm = connectivityManager ?: return
        val req = NetworkRequest.Builder()
            .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            .build()
        val cb = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                val meta = activeMetadata ?: return
                val current = transport?.state?.value
                if (current is ConnectionState.Reconnecting || current is ConnectionState.Disconnected) {
                    serviceScope.launch {
                        val settings = app.store.settings.first()
                        if (settings.autoReconnect && meta.pairingStatus == PairingMetadata.STATUS_PAIRED) {
                            startSession()
                        }
                    }
                }
            }
        }
        networkCallback = cb
        try {
            cm.registerNetworkCallback(req, cb)
        } catch (_: Exception) {
            networkCallback = null
        }
    }

    private fun unregisterNetworkCallback() {
        val cb = networkCallback ?: return
        networkCallback = null
        try {
            connectivityManager?.unregisterNetworkCallback(cb)
        } catch (_: Exception) {
            // Safe ignore if callback was already unregistered.
        }
    }

    companion object {
        const val ACTION_CONNECT = "com.nexus.companion.phone.ACTION_CONNECT"
        const val ACTION_DISCONNECT = "com.nexus.companion.phone.ACTION_DISCONNECT"
        const val ACTION_STOP_LOCATE = "com.nexus.companion.phone.ACTION_STOP_LOCATE"

        fun connectIntent(context: Context): Intent =
            Intent(context, CompanionService::class.java).setAction(ACTION_CONNECT)

        fun disconnectIntent(context: Context): Intent =
            Intent(context, CompanionService::class.java).setAction(ACTION_DISCONNECT)
    }
}
