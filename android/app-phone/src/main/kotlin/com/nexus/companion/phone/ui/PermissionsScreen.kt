package com.nexus.companion.phone.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.nexus.companion.core.capabilities.PermissionState

@Composable
fun PermissionsScreen(
    uiState: CompanionUiState,
    onRequestNotifications: () -> Unit,
    onOpenAppSettings: () -> Unit,
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text(
            text = "Permissions",
            style = MaterialTheme.typography.headlineSmall,
            modifier = Modifier.semantics { heading() },
        )
        Text(
            text = "Nexus never prompts automatically on launch. Grant permissions only when needed.",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )

        Card(modifier = Modifier.fillMaxWidth()) {
            Column(
                modifier = Modifier.padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text("Notifications", style = MaterialTheme.typography.titleMedium)
                Text(
                    text = "Status: ${formatPermission(uiState.notificationPermission)}",
                    style = MaterialTheme.typography.bodyMedium,
                )
                Text(
                    text = "Shows the persistent connection status notification, Disconnect button, Locate stop button, and Android 15 background app-open tap prompts.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                when (uiState.notificationPermission) {
                    PermissionState.GRANTED, PermissionState.NOT_REQUIRED -> Unit
                    PermissionState.DENIED_PERMANENTLY -> {
                        OutlinedButton(onClick = onOpenAppSettings) {
                            Text("Open App Settings")
                        }
                    }
                    else -> {
                        Button(onClick = onRequestNotifications) {
                            Text("Allow Notifications")
                        }
                    }
                }
            }
        }

        Card(modifier = Modifier.fillMaxWidth()) {
            Column(
                modifier = Modifier.padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Text("Vibration (Locate Alert)", style = MaterialTheme.typography.titleMedium)
                Text(
                    text = "Status: ${formatPermission(uiState.vibratePermission)}",
                    style = MaterialTheme.typography.bodyMedium,
                )
                Text(
                    text = "Normal install-time permission used only by device.locate (auto-stops after 15 seconds).",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }

        Card(modifier = Modifier.fillMaxWidth()) {
            Column(
                modifier = Modifier.padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text("Samsung Battery Optimization Guidance", style = MaterialTheme.typography.titleMedium)
                Text(
                    text = "On Samsung One UI (Android 15), aggressive battery saving can pause background connections. For reliable background operation, open App Info → Battery and choose Unrestricted.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                OutlinedButton(onClick = onOpenAppSettings) {
                    Text("Open App Info")
                }
            }
        }

        Spacer(modifier = Modifier.height(8.dp))
    }
}

private fun formatPermission(state: PermissionState): String = when (state) {
    PermissionState.GRANTED -> "Granted"
    PermissionState.NOT_REQUIRED -> "Not required on this Android version"
    PermissionState.NOT_REQUESTED -> "Not requested yet"
    PermissionState.DENIED -> "Denied"
    PermissionState.DENIED_PERMANENTLY -> "Permanently denied (enable in Settings)"
    PermissionState.REQUIRES_USER_APPROVAL -> "Requires approval"
    PermissionState.UNAVAILABLE -> "Unavailable"
}
