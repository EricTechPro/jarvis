package com.nexus.companion.phone

import android.app.Application
import android.content.Context
import android.os.Build
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.preferencesDataStore
import com.nexus.companion.core.capabilities.CapabilityEvaluator
import com.nexus.companion.core.capabilities.CapabilityExecutor
import com.nexus.companion.core.capabilities.CapabilityRegistry
import com.nexus.companion.core.capabilities.GuardedCapabilityExecutor
import com.nexus.companion.core.crypto.AndroidKeyStoreIdentityProvider
import com.nexus.companion.core.crypto.AndroidKeyStoreSecretBox
import com.nexus.companion.core.network.ConnectionState
import com.nexus.companion.core.network.PairingClient
import com.nexus.companion.core.store.DataStoreCompanionStore
import com.nexus.companion.phone.capabilities.AppLauncher
import com.nexus.companion.phone.capabilities.DeviceLocator
import com.nexus.companion.phone.capabilities.MediaController
import com.nexus.companion.phone.capabilities.PhoneBatteryReader
import com.nexus.companion.phone.capabilities.PhoneCapabilityExecutor
import com.nexus.companion.phone.permissions.AndroidPermissionManager
import com.nexus.companion.phone.service.NotificationHelper
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

private val Context.companionDataStore: DataStore<Preferences> by preferencesDataStore(
    name = "nexus_companion_store",
)

/**
 * Application container wiring shared :core modules to :app-phone.
 * The raw [CapabilityExecutor] delegate stays strictly private and is only reachable via [guardedExecutor].
 */
class NexusCompanionApp : Application() {
    lateinit var store: DataStoreCompanionStore
        private set
    lateinit var identityProvider: AndroidKeyStoreIdentityProvider
        private set
    lateinit var secretBox: AndroidKeyStoreSecretBox
        private set
    lateinit var pairingClient: PairingClient
        private set
    lateinit var permissionManager: AndroidPermissionManager
        private set
    lateinit var batteryReader: PhoneBatteryReader
        private set
    lateinit var notificationHelper: NotificationHelper
        private set
    lateinit var guardedExecutor: GuardedCapabilityExecutor
        private set
    lateinit var locateActive: StateFlow<Boolean>
        private set

    // Strictly private raw adapters — reachable only through [guardedExecutor].
    private lateinit var deviceLocator: DeviceLocator
    private lateinit var mediaController: MediaController
    private lateinit var appLauncher: AppLauncher
    private val appInForeground = AtomicBoolean(false)

    private val phoneMvpCapabilities: Set<String> by lazy {
        CapabilityRegistry.mvpForDeviceKind("android_phone").map { it.id }.toSet()
    }
    private lateinit var privateExecutorDelegate: CapabilityExecutor

    private val _connectionState = MutableStateFlow<ConnectionState>(ConnectionState.Disconnected)
    val connectionState: StateFlow<ConnectionState> = _connectionState.asStateFlow()

    override fun onCreate() {
        super.onCreate()
        store = DataStoreCompanionStore(companionDataStore)
        identityProvider = AndroidKeyStoreIdentityProvider()
        secretBox = AndroidKeyStoreSecretBox()
        pairingClient = PairingClient()
        permissionManager = AndroidPermissionManager(this)
        batteryReader = PhoneBatteryReader(this)
        notificationHelper = NotificationHelper(this).also { it.ensureChannels() }
        deviceLocator = DeviceLocator(this, notificationHelper)
        locateActive = deviceLocator.isActive
        mediaController = MediaController(this)
        appLauncher = AppLauncher(
            context = this,
            notifications = notificationHelper,
            isAppInForeground = { appInForeground.get() },
        )
        privateExecutorDelegate = PhoneCapabilityExecutor(
            deviceModel = Build.MODEL ?: "Android Phone",
            androidVersion = Build.VERSION.RELEASE ?: "unknown",
            readBattery = { batteryReader.read() },
            startLocate = { mode -> deviceLocator.start(cmdId = null, mode = mode) },
            runMediaAction = { action -> mediaController.execute(action) },
            launchApp = { app -> appLauncher.launch(app) },
        )
        guardedExecutor = GuardedCapabilityExecutor(
            evaluator = CapabilityEvaluator(
                supportedOnDevice = phoneMvpCapabilities,
                enforceMvpScope = true,
            ),
            permissionsProvider = { permissionManager.buildSnapshot() },
            delegate = privateExecutorDelegate,
        )
    }

    internal fun setAppInForeground(inForeground: Boolean) {
        appInForeground.set(inForeground)
    }

    internal fun publishConnectionState(state: ConnectionState) {
        _connectionState.value = state
    }

    internal fun onStopLocateRequested() {
        deviceLocator.stop()
    }
}
