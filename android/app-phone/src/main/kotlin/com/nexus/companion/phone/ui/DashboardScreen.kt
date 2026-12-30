package com.nexus.companion.phone.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.nexus.companion.core.capabilities.CapabilityAvailability
import com.nexus.companion.core.network.ConnectionState
import com.nexus.companion.core.protocol.ProtocolConstants

@Composable
fun DashboardScreen(
    uiState: CompanionUiState,
    onConnect: () -> Unit,
    onDisconnect: () -> Unit,
    onUnpairClick: () -> Unit,
    onGoToPairing: () -> Unit,
    onStopLocate: () -> Unit,
    onRefresh: () -> Unit,
) {
    var showOutOfScope by remember { mutableStateOf(false) }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text(
            text = "Nexus Companion",
            style = MaterialTheme.typography.headlineSmall,
            modifier = Modifier.semantics { heading() },
        )

        if (uiState.locateActive) {
            Card(
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.errorContainer),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Column(
                    modifier = Modifier.padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Text(
                        text = "Locate alert is ringing / vibrating",
                        style = MaterialTheme.typography.titleMedium,
                        color = MaterialTheme.colorScheme.onErrorContainer,
                    )
                    Button(
                        onClick = onStopLocate,
                        colors = ButtonDefaults.buttonColors(
                            containerColor = MaterialTheme.colorScheme.error,
                            contentColor = MaterialTheme.colorScheme.onError,
                        ),
                    ) {
                        Text("Stop ringing")
                    }
                }
            }
        }

        // Connection status card
        Card(modifier = Modifier.fillMaxWidth()) {
            Column(
                modifier = Modifier.padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Text(
                    text = "Connection Status",
                    style = MaterialTheme.typography.titleMedium,
                )
                Text(
                    text = formatConnectionState(uiState.connectionState),
                    style = MaterialTheme.typography.bodyLarge,
                )
                Text(
                    text = "Protocol v${ProtocolConstants.PROTOCOL_VERSION}",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }

        // Paired desktop card
        Card(modifier = Modifier.fillMaxWidth()) {
            Column(
                modifier = Modifier.padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(
                    text = "Paired Desktop",
                    style = MaterialTheme.typography.titleMedium,
                )
                val meta = uiState.pairingMetadata
                if (meta == null) {
                    Text(
                        text = "Not paired with a Nexus desktop yet.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Button(onClick = onGoToPairing) {
                        Text("Pair with Desktop")
                    }
                } else {
                    Text("Host: ${meta.hostId}", style = MaterialTheme.typography.bodyMedium)
                    Text(
                        text = "Endpoint: ${meta.lastHost ?: "unknown"}:${meta.lastPort}",
                        style = MaterialTheme.typography.bodyMedium,
                    )
                    Text(
                        text = "Pin: ${meta.hostCertFingerprint.take(16)}…",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Text(
                        text = "Device ID: ${meta.deviceId}",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        val isBusy = uiState.connectionState is ConnectionState.Connected ||
                            uiState.connectionState is ConnectionState.Connecting ||
                            uiState.connectionState is ConnectionState.Authenticating ||
                            uiState.connectionState is ConnectionState.Reconnecting
                        if (isBusy) {
                            OutlinedButton(onClick = onDisconnect) {
                                Text("Disconnect")
                            }
                        } else {
                            Button(onClick = onConnect) {
                                Text("Connect")
                            }
                        }
                        TextButton(onClick = onUnpairClick) {
                            Text("Unpair")
                        }
                    }
                }
            }
        }

        // Battery card
        Card(modifier = Modifier.fillMaxWidth()) {
            Column(
                modifier = Modifier.padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Text("Battery Status", style = MaterialTheme.typography.titleMedium)
                    TextButton(onClick = onRefresh) {
                        Text("Refresh")
                    }
                }
                val bat = uiState.batteryStatus
                if (bat == null) {
                    Text("Battery info unavailable.", style = MaterialTheme.typography.bodyMedium)
                } else {
                    val pctText = bat.percent?.let { "$it%" } ?: "unknown"
                    Text(
                        text = "$pctText · ${bat.statusLabel}${if (bat.powerSaveMode) " · Power Saver ON" else ""}",
                        style = MaterialTheme.typography.bodyMedium,
                    )
                    bat.temperatureC?.let {
                        Text(
                            text = "Temperature: ${"%.1f".format(it)} °C",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
            }
        }

        // Capabilities card
        val mvpCaps = uiState.capabilities.filter { it.isMvp }
        val otherCaps = uiState.capabilities.filterNot { it.isMvp }
        Card(modifier = Modifier.fillMaxWidth()) {
            Column(
                modifier = Modifier.padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text("MVP Capabilities", style = MaterialTheme.typography.titleMedium)
                for (cap in mvpCaps) {
                    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(
                            text = "${cap.label} · ${formatAvailability(cap.availability)}",
                            style = MaterialTheme.typography.bodyMedium,
                        )
                        Text(
                            text = "${cap.id} · ${cap.policy.name} · ${cap.riskLevel.name}",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    HorizontalDivider()
                }
                if (otherCaps.isNotEmpty()) {
                    TextButton(onClick = { showOutOfScope = !showOutOfScope }) {
                        Text(if (showOutOfScope) "Hide out-of-scope (${otherCaps.size})" else "Show out-of-scope (${otherCaps.size})")
                    }
                    if (showOutOfScope) {
                        for (cap in otherCaps) {
                            Text(
                                text = "${cap.label} (${cap.id}) — Disabled in MVP",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                }
            }
        }

        Spacer(modifier = Modifier.height(8.dp))
    }
}

private fun formatConnectionState(state: ConnectionState): String = when (state) {
    ConnectionState.Disconnected -> "Disconnected"
    is ConnectionState.Connecting -> "Connecting to ${state.endpoint.host}:${state.endpoint.port}…"
    is ConnectionState.Authenticating -> "Authenticating with ${state.endpoint.host}…"
    is ConnectionState.Connected -> "Connected (${state.endpoint.host}:${state.endpoint.port})"
    is ConnectionState.Reconnecting -> "Reconnecting (attempt ${state.attempt}, next in ${state.nextDelayMs / 1000}s)"
    is ConnectionState.Error -> "Error (${state.code}): ${state.message}"
}

private fun formatAvailability(availability: CapabilityAvailability): String = when (availability) {
    CapabilityAvailability.AVAILABLE -> "Ready"
    CapabilityAvailability.REQUIRES_PERMISSION -> "Permission required"
    CapabilityAvailability.REQUIRES_APPROVAL -> "Approval required"
    CapabilityAvailability.UNAVAILABLE -> "Unavailable"
    CapabilityAvailability.BLOCKED -> "Blocked"
}
