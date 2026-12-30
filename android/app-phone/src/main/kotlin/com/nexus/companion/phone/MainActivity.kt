package com.nexus.companion.phone

import android.Manifest
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.nexus.companion.phone.service.CompanionService
import com.nexus.companion.phone.ui.AppRoute
import com.nexus.companion.phone.ui.CompanionViewModel
import com.nexus.companion.phone.ui.DashboardScreen
import com.nexus.companion.phone.ui.PairingScreen
import com.nexus.companion.phone.ui.PermissionsScreen
import com.nexus.companion.phone.ui.SettingsScreen

/** Single-activity Compose Material 3 shell for the Nexus Phone Companion MVP (D4.9c). */
class MainActivity : ComponentActivity() {
    private lateinit var app: NexusCompanionApp
    private lateinit var viewModel: CompanionViewModel

    private val notificationPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) { granted ->
        val rationale = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ActivityCompat.shouldShowRequestPermissionRationale(this, Manifest.permission.POST_NOTIFICATIONS)
        } else {
            false
        }
        viewModel.recordNotificationPermissionResult(granted = granted, shouldShowRationale = rationale)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        app = application as NexusCompanionApp
        viewModel = ViewModelProvider(this, CompanionViewModel.Factory(app))[CompanionViewModel::class.java]

        setContent {
            MaterialTheme(colorScheme = darkColorScheme()) {
                val uiState by viewModel.uiState.collectAsStateWithLifecycle()

                Scaffold(
                    bottomBar = {
                        NavigationBar {
                            for (route in AppRoute.entries) {
                                NavigationBarItem(
                                    selected = uiState.route == route,
                                    onClick = { viewModel.selectRoute(route) },
                                    icon = { Text(route.badge, style = MaterialTheme.typography.labelLarge) },
                                    label = { Text(route.label) },
                                )
                            }
                        }
                    },
                ) { innerPadding ->
                    Box(
                        modifier = Modifier
                            .fillMaxSize()
                            .padding(innerPadding),
                    ) {
                        when (uiState.route) {
                            AppRoute.DASHBOARD -> DashboardScreen(
                                uiState = uiState,
                                onConnect = { startCompanionService() },
                                onDisconnect = { stopCompanionService() },
                                onUnpairClick = { viewModel.requestUnpairConfirmation() },
                                onGoToPairing = { viewModel.selectRoute(AppRoute.PAIRING) },
                                onStopLocate = { viewModel.stopLocate() },
                                onRefresh = { viewModel.refreshDeviceStatus(this@MainActivity) },
                            )
                            AppRoute.PAIRING -> PairingScreen(
                                uiState = uiState,
                                onHostChange = viewModel::updatePairingHost,
                                onPortChange = viewModel::updatePairingPort,
                                onFingerprintChange = viewModel::updatePairingFingerprint,
                                onCodeChange = viewModel::updatePairingCode,
                                onDisplayNameChange = viewModel::updatePairingDisplayName,
                                onRequestApproval = viewModel::requestPairingApproval,
                                onConfirmApproved = {
                                    viewModel.confirmPairingApproved(
                                        onPairedSuccess = {
                                            ContextCompat.startForegroundService(app, CompanionService.connectIntent(app))
                                        },
                                    )
                                },
                                onDismissApproval = viewModel::dismissPairingApproval,
                            )
                            AppRoute.PERMISSIONS -> PermissionsScreen(
                                uiState = uiState,
                                onRequestNotifications = { requestNotificationsIfNeeded() },
                                onOpenAppSettings = { openAppSettings() },
                            )
                            AppRoute.SETTINGS -> SettingsScreen(
                                uiState = uiState,
                                onAutoReconnectChange = viewModel::setAutoReconnect,
                                onPreferredPortInputChange = viewModel::updatePreferredPortInput,
                                onSavePreferredPort = viewModel::savePreferredPort,
                                onUnpairClick = viewModel::requestUnpairConfirmation,
                            )
                        }
                    }
                }

                if (uiState.unpairConfirmOpen) {
                    AlertDialog(
                        onDismissRequest = viewModel::dismissUnpairConfirmation,
                        title = { Text("Unpair Desktop?") },
                        text = {
                            Text("This disconnects the companion service, clears paired desktop metadata, and deletes the local encrypted device credential.")
                        },
                        confirmButton = {
                            Button(
                                onClick = { viewModel.confirmUnpair(onStopService = { stopCompanionService() }) },
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = MaterialTheme.colorScheme.error,
                                    contentColor = MaterialTheme.colorScheme.onError,
                                ),
                            ) {
                                Text("Unpair")
                            }
                        },
                        dismissButton = {
                            TextButton(onClick = viewModel::dismissUnpairConfirmation) {
                                Text("Cancel")
                            }
                        },
                    )
                }
            }
        }
    }

    override fun onStart() {
        super.onStart()
        app.setAppInForeground(true)
        viewModel.refreshDeviceStatus(this)
    }

    override fun onStop() {
        app.setAppInForeground(false)
        super.onStop()
    }

    private fun startCompanionService() {
        ContextCompat.startForegroundService(this, CompanionService.connectIntent(this))
    }

    private fun stopCompanionService() {
        try {
            startService(CompanionService.disconnectIntent(this))
        } catch (_: Exception) {
            // Safe ignore if service is not running.
        }
    }

    private fun requestNotificationsIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            app.permissionManager.markRequested(Manifest.permission.POST_NOTIFICATIONS)
            notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
    }

    private fun openAppSettings() {
        startActivity(app.permissionManager.createAppSettingsIntent())
    }
}
