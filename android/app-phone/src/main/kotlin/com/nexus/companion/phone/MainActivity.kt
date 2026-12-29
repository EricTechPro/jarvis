package com.nexus.companion.phone

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Card
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.nexus.companion.core.capabilities.CapabilityRegistry
import com.nexus.companion.core.network.ConnectionState
import com.nexus.companion.core.network.NexusEndpoint
import com.nexus.companion.core.protocol.ProtocolConstants

/** Minimal D4.8 phone shell displaying placeholder state backed by shared :core modules. */
class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            MaterialTheme(colorScheme = darkColorScheme()) {
                Surface(modifier = Modifier.fillMaxSize()) {
                    PhoneShellScreen(
                        connectionState = ConnectionState.Disconnected,
                        capabilityCount = CapabilityRegistry.all().size,
                    )
                }
            }
        }
    }
}

@Composable
private fun PhoneShellScreen(
    connectionState: ConnectionState,
    capabilityCount: Int,
) {
    val stateLabel = when (connectionState) {
        ConnectionState.Disconnected -> "Disconnected"
        is ConnectionState.Connecting -> "Connecting"
        is ConnectionState.Authenticating -> "Authenticating"
        is ConnectionState.Connected -> "Connected"
        is ConnectionState.Reconnecting -> "Reconnecting"
        is ConnectionState.Error -> "Error: ${connectionState.code}"
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Text(
            text = "Nexus Companion",
            style = MaterialTheme.typography.headlineMedium,
        )
        Text(
            text = "Phone Shell · Stage D4.8 Foundation",
            style = MaterialTheme.typography.titleSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )

        Card(modifier = Modifier.fillMaxWidth()) {
            Column(
                modifier = Modifier.padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(
                    text = "Status: $stateLabel",
                    style = MaterialTheme.typography.titleMedium,
                )
                Text(
                    text = "Protocol v${ProtocolConstants.PROTOCOL_VERSION} · Default port ${NexusEndpoint.DEFAULT_PORT}",
                    style = MaterialTheme.typography.bodyMedium,
                )
                Text(
                    text = "Registered capabilities: $capabilityCount",
                    style = MaterialTheme.typography.bodyMedium,
                )
            }
        }

        Spacer(modifier = Modifier.height(4.dp))
        Text(
            text = "LAN pairing and pinned WSS transport are intentionally disabled in D4.8 and scheduled for D4.11.",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}
