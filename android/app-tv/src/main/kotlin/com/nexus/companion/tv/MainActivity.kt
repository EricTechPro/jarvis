package com.nexus.companion.tv

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.unit.dp
import androidx.tv.material3.Button
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Surface
import androidx.tv.material3.Text
import androidx.tv.material3.darkColorScheme
import com.nexus.companion.core.capabilities.CapabilityRegistry
import com.nexus.companion.core.network.ConnectionState
import com.nexus.companion.core.network.NexusEndpoint
import com.nexus.companion.core.protocol.ProtocolConstants

/** Minimal D4.8 Android TV shell using Compose for TV Material 3 and D-pad initial focus. */
class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            MaterialTheme(colorScheme = darkColorScheme()) {
                Surface(modifier = Modifier.fillMaxSize()) {
                    TvShellScreen(
                        connectionState = ConnectionState.Disconnected,
                        capabilityCount = CapabilityRegistry.all().size,
                    )
                }
            }
        }
    }
}

@Composable
private fun TvShellScreen(
    connectionState: ConnectionState,
    capabilityCount: Int,
) {
    val focusRequester = remember { FocusRequester() }
    var statusNote by remember { mutableStateOf("Press OK to verify D-pad focus.") }

    LaunchedEffect(Unit) {
        focusRequester.requestFocus()
    }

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
            .padding(48.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Text(
            text = "Nexus Companion TV",
            style = MaterialTheme.typography.headlineLarge,
        )
        Text(
            text = "TV Shell · Stage D4.8 Foundation · Status: $stateLabel",
            style = MaterialTheme.typography.titleMedium,
        )
        Text(
            text = "Protocol v${ProtocolConstants.PROTOCOL_VERSION} · Port ${NexusEndpoint.DEFAULT_PORT} · Capabilities: $capabilityCount",
            style = MaterialTheme.typography.bodyLarge,
        )
        Spacer(modifier = Modifier.height(8.dp))
        Button(
            onClick = { statusNote = "D-pad focus confirmed. Pairing is scheduled for D4.11." },
            modifier = Modifier.focusRequester(focusRequester),
        ) {
            Text(text = "Verify Focus")
        }
        Text(
            text = statusNote,
            style = MaterialTheme.typography.bodyMedium,
        )
        Text(
            text = "Vise 32-inch TV model/OS & Remote Protocol v2 compatibility remain unverified until D4.10.",
            style = MaterialTheme.typography.bodySmall,
        )
    }
}
