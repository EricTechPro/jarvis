package com.nexus.companion.phone.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp

@Composable
fun PairingScreen(
    uiState: CompanionUiState,
    onHostChange: (String) -> Unit,
    onPortChange: (String) -> Unit,
    onFingerprintChange: (String) -> Unit,
    onCodeChange: (String) -> Unit,
    onDisplayNameChange: (String) -> Unit,
    onRequestApproval: () -> Unit,
    onConfirmApproved: () -> Unit,
    onDismissApproval: () -> Unit,
) {
    val form = uiState.pairingForm
    val submitting = uiState.pairingStatus is PairingUiStatus.Submitting

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text(
            text = "Manual Pairing",
            style = MaterialTheme.typography.headlineSmall,
            modifier = Modifier.semantics { heading() },
        )
        Text(
            text = "Enter the desktop details shown in Nexus. For USB/Wi-Fi adb reverse testing, use host 127.0.0.1 and port 48731. Pairing codes are cleared immediately after submission.",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )

        OutlinedTextField(
            value = form.host,
            onValueChange = onHostChange,
            label = { Text("Host / IP") },
            singleLine = true,
            enabled = !submitting,
            modifier = Modifier.fillMaxWidth(),
        )
        OutlinedTextField(
            value = form.portText,
            onValueChange = onPortChange,
            label = { Text("Port (default 48731)") },
            singleLine = true,
            enabled = !submitting,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
            modifier = Modifier.fillMaxWidth(),
        )
        OutlinedTextField(
            value = form.fingerprint,
            onValueChange = onFingerprintChange,
            label = { Text("SHA-256 Certificate Fingerprint") },
            singleLine = false,
            minLines = 2,
            enabled = !submitting,
            modifier = Modifier.fillMaxWidth(),
        )
        OutlinedTextField(
            value = form.pairingCode,
            onValueChange = onCodeChange,
            label = { Text("6-Digit Pairing Code") },
            singleLine = true,
            enabled = !submitting,
            visualTransformation = PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword),
            modifier = Modifier.fillMaxWidth(),
        )
        OutlinedTextField(
            value = form.displayName,
            onValueChange = onDisplayNameChange,
            label = { Text("Device Display Name") },
            singleLine = true,
            enabled = !submitting,
            modifier = Modifier.fillMaxWidth(),
        )

        uiState.pairingValidationError?.let { msg ->
            Text(
                text = msg,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.error,
            )
        }

        when (val status = uiState.pairingStatus) {
            PairingUiStatus.Idle -> Unit
            PairingUiStatus.Submitting -> {
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    CircularProgressIndicator(modifier = Modifier.size(20.dp), strokeWidth = 2.dp)
                    Text("Verifying certificate pin and pairing…", style = MaterialTheme.typography.bodyMedium)
                }
            }
            is PairingUiStatus.Succeeded -> {
                Card(modifier = Modifier.fillMaxWidth()) {
                    Text(
                        text = "Paired with ${status.hostId} as ${status.deviceId}.",
                        modifier = Modifier.padding(12.dp),
                        style = MaterialTheme.typography.bodyMedium,
                    )
                }
            }
            is PairingUiStatus.Failed -> {
                Card(
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.errorContainer),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text(
                        text = "Pairing failed (${status.code}): ${status.message}",
                        modifier = Modifier.padding(12.dp),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onErrorContainer,
                    )
                }
            }
        }

        Button(
            onClick = onRequestApproval,
            enabled = !submitting,
            modifier = Modifier.fillMaxWidth(),
        ) {
            Text("Review & Approve Pairing")
        }

        Spacer(modifier = Modifier.height(8.dp))
    }

    val pending = uiState.pendingApproval
    if (pending != null) {
        AlertDialog(
            onDismissRequest = onDismissApproval,
            title = { Text("Approve Desktop Pairing?") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Verify this matches your Nexus desktop before approving:")
                    Text("Endpoint: ${pending.host}:${pending.port}", style = MaterialTheme.typography.bodyMedium)
                    Text("Device Name: ${pending.displayName}", style = MaterialTheme.typography.bodyMedium)
                    Text(
                        text = "SHA-256 Pin:\n${ManualPairingValidator.formatFingerprintGrouped(pending.normalizedFingerprint)}",
                        style = MaterialTheme.typography.bodySmall,
                    )
                    Text(
                        text = "MVP capabilities granted: ${pending.capabilities.joinToString(", ")}",
                        style = MaterialTheme.typography.bodySmall,
                    )
                }
            },
            confirmButton = {
                Button(onClick = onConfirmApproved) {
                    Text("Approve & Pair")
                }
            },
            dismissButton = {
                TextButton(onClick = onDismissApproval) {
                    Text("Cancel")
                }
            },
        )
    }
}
