package com.nexus.companion.phone.ui

import android.app.Activity
import android.os.Build
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.nexus.companion.core.capabilities.CapabilityEvaluator
import com.nexus.companion.core.capabilities.CapabilityRegistry
import com.nexus.companion.core.crypto.KeyStoreProvider
import com.nexus.companion.core.crypto.SecretBoxKeyInvalidatedException
import com.nexus.companion.core.network.NexusEndpoint
import com.nexus.companion.core.network.PairingResult
import com.nexus.companion.core.protocol.DeviceErrorCodes
import com.nexus.companion.core.protocol.PairingRequest
import com.nexus.companion.core.store.CompanionSettings
import com.nexus.companion.core.store.PairingMetadata
import com.nexus.companion.core.store.StoreValidation
import com.nexus.companion.phone.NexusCompanionApp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Configuration-change-safe ViewModel coordinating UI state across Dashboard, Pairing,
 * Permissions, and Settings. Never exposes private keys, tokens, or raw capability executors.
 */
class CompanionViewModel(
    private val app: NexusCompanionApp,
) : ViewModel() {
    private val phoneMvpCapIds: Set<String> =
        CapabilityRegistry.mvpForDeviceKind("android_phone").map { it.id }.toSet()
    private val evaluator = CapabilityEvaluator(
        supportedOnDevice = phoneMvpCapIds,
        enforceMvpScope = true,
    )

    private val _uiState = MutableStateFlow(
        CompanionUiState(
            pairingForm = ManualPairingForm(displayName = defaultDeviceName()),
        ),
    )
    val uiState: StateFlow<CompanionUiState> = _uiState.asStateFlow()

    init {
        observeAppFlows()
        loadPublicIdentityFingerprint()
        refreshDeviceStatus()
    }

    private fun observeAppFlows() {
        viewModelScope.launch {
            app.connectionState.collect { st ->
                _uiState.update { it.copy(connectionState = st) }
            }
        }
        viewModelScope.launch {
            app.locateActive.collect { active ->
                _uiState.update { it.copy(locateActive = active) }
            }
        }
        viewModelScope.launch {
            app.store.pairingMetadata.collect { meta ->
                _uiState.update { it.copy(pairingMetadata = meta) }
            }
        }
        viewModelScope.launch {
            app.store.settings.collect { settings ->
                _uiState.update {
                    it.copy(
                        settings = settings,
                        preferredPortInput = settings.preferredPort.toString(),
                        pairingForm = if (it.pairingForm.portText.isBlank()) {
                            it.pairingForm.copy(portText = settings.preferredPort.toString())
                        } else {
                            it.pairingForm
                        },
                    )
                }
            }
        }
    }

    private fun loadPublicIdentityFingerprint() {
        viewModelScope.launch {
            val fp = withContext(Dispatchers.IO) {
                try {
                    app.identityProvider.getPublicKeyInfo(KeyStoreProvider.DEFAULT_KEY_ALIAS)?.fingerprintSha256
                } catch (_: Exception) {
                    null
                }
            }
            _uiState.update { it.copy(devicePublicKeyFingerprint = fp) }
        }
    }

    fun selectRoute(route: AppRoute) {
        _uiState.update {
            it.copy(
                route = route,
                settingsMessage = null,
            )
        }
        if (route == AppRoute.DASHBOARD || route == AppRoute.PERMISSIONS) {
            refreshDeviceStatus()
        }
    }

    fun refreshDeviceStatus(activity: Activity? = null) {
        val battery = try {
            app.batteryReader.read()
        } catch (_: Exception) {
            null
        }
        val snapshot = app.permissionManager.buildSnapshot(activity)
        val notifState = app.permissionManager.notificationPermissionState(activity)
        val vibrateState = snapshot.stateFor("android.permission.VIBRATE")
        val phoneCaps = CapabilityRegistry.forDeviceKind("android_phone").map { spec ->
            CapabilityDisplayItem(
                id = spec.id,
                label = spec.label,
                description = spec.description,
                policy = spec.policy,
                riskLevel = spec.riskLevel,
                availability = evaluator.availabilityFor(spec.id, "android_phone", snapshot),
                isMvp = spec.availableInMvp,
            )
        }.sortedWith(compareByDescending<CapabilityDisplayItem> { it.isMvp }.thenBy { it.id })

        _uiState.update {
            it.copy(
                batteryStatus = battery,
                notificationPermission = notifState,
                vibratePermission = vibrateState,
                capabilities = phoneCaps,
            )
        }
    }

    fun recordNotificationPermissionResult(granted: Boolean, shouldShowRationale: Boolean) {
        val next = app.permissionManager.recordRuntimeResult(
            permission = "android.permission.POST_NOTIFICATIONS",
            granted = granted,
            shouldShowRationale = shouldShowRationale,
        )
        _uiState.update { it.copy(notificationPermission = next) }
        refreshDeviceStatus()
    }

    fun updatePairingHost(value: String) = updatePairingForm { it.copy(host = value) }
    fun updatePairingPort(value: String) = updatePairingForm { it.copy(portText = value.filter(Char::isDigit).take(5)) }
    fun updatePairingFingerprint(value: String) = updatePairingForm { it.copy(fingerprint = value) }
    fun updatePairingCode(value: String) = updatePairingForm { it.copy(pairingCode = value.filter(Char::isDigit).take(6)) }
    fun updatePairingDisplayName(value: String) = updatePairingForm { it.copy(displayName = value.take(60)) }

    private fun updatePairingForm(transform: (ManualPairingForm) -> ManualPairingForm) {
        _uiState.update {
            it.copy(
                pairingForm = transform(it.pairingForm),
                pairingValidationError = null,
                pairingStatus = if (it.pairingStatus is PairingUiStatus.Failed) PairingUiStatus.Idle else it.pairingStatus,
            )
        }
    }

    /** Validates manual input and opens the mandatory explicit approval sheet (never submits directly). */
    fun requestPairingApproval() {
        when (val validated = ManualPairingValidator.validate(_uiState.value.pairingForm)) {
            is ManualPairingValidator.Result.Invalid -> {
                _uiState.update { it.copy(pairingValidationError = validated.message) }
            }
            is ManualPairingValidator.Result.Ok -> {
                val v = validated.value
                _uiState.update {
                    it.copy(
                        pairingValidationError = null,
                        pendingApproval = PendingPairingApproval(
                            host = v.host,
                            port = v.port,
                            normalizedFingerprint = v.normalizedFingerprint,
                            displayName = v.displayName,
                            capabilities = phoneMvpCapIds.sorted(),
                        ),
                    )
                }
            }
        }
    }

    fun dismissPairingApproval() {
        _uiState.update { it.copy(pendingApproval = null) }
    }

    /**
     * Submits `POST /pair` ONLY after explicit user approval.
     * Immediately clears the 6-digit pairing code from UI state upon submission.
     */
    fun confirmPairingApproved(onPairedSuccess: () -> Unit) {
        val approval = _uiState.value.pendingApproval ?: return
        val codeToSend = _uiState.value.pairingForm.pairingCode.trim()
        // Clear sensitive one-time pairing code from UI state immediately.
        _uiState.update {
            it.copy(
                pendingApproval = null,
                pairingForm = it.pairingForm.copy(pairingCode = ""),
                pairingStatus = PairingUiStatus.Submitting,
                pairingValidationError = null,
            )
        }

        viewModelScope.launch {
            if (codeToSend.length != 6) {
                _uiState.update {
                    it.copy(
                        pairingStatus = PairingUiStatus.Failed(
                            DeviceErrorCodes.INVALID_MESSAGE,
                            "Pairing code was cleared or invalid. Enter a fresh code.",
                        ),
                    )
                }
                return@launch
            }
            val result = withContext(Dispatchers.IO) {
                val identity = try {
                    app.identityProvider.getOrCreateIdentity(KeyStoreProvider.DEFAULT_KEY_ALIAS)
                } catch (e: Exception) {
                    return@withContext PairingResult.Err(
                        DeviceErrorCodes.INTERNAL_ERROR,
                        "Failed to access Android Keystore identity.",
                    )
                }
                val pubPem = try {
                    app.identityProvider.getPublicKeyPem(KeyStoreProvider.DEFAULT_KEY_ALIAS)
                } catch (_: Exception) {
                    null
                }
                _uiState.update { it.copy(devicePublicKeyFingerprint = identity.publicKey.fingerprintSha256) }

                val endpoint = NexusEndpoint(
                    host = approval.host,
                    port = approval.port,
                    hostCertFingerprint = approval.normalizedFingerprint,
                )
                val request = PairingRequest(
                    code = codeToSend,
                    displayName = approval.displayName,
                    kind = "android_phone",
                    capabilities = approval.capabilities,
                    publicKeyPem = pubPem,
                )
                app.pairingClient.pair(endpoint, request)
            }

            when (result) {
                is PairingResult.Err -> {
                    _uiState.update {
                        it.copy(pairingStatus = PairingUiStatus.Failed(result.code, result.message))
                    }
                }
                is PairingResult.Ok -> {
                    val resp = result.value
                    val deviceId = resp.deviceId
                    val hostId = resp.hostId
                    val hostFp = resp.certFingerprint
                    val token = resp.deviceToken
                    if (deviceId == null || hostId == null || hostFp == null || token == null) {
                        _uiState.update {
                            it.copy(
                                pairingStatus = PairingUiStatus.Failed(
                                    DeviceErrorCodes.INVALID_MESSAGE,
                                    "Desktop returned an incomplete pairing response.",
                                ),
                            )
                        }
                        return@launch
                    }
                    try {
                        withContext(Dispatchers.IO) {
                            val sealed = app.secretBox.encrypt(token.toByteArray(Charsets.UTF_8))
                            val meta = PairingMetadata(
                                hostId = hostId,
                                hostCertFingerprint = hostFp.lowercase(),
                                deviceId = deviceId,
                                displayName = approval.displayName,
                                kind = "android_phone",
                                pairedAtMs = System.currentTimeMillis(),
                                lastPort = approval.port,
                                lastHost = approval.host,
                                pairingStatus = PairingMetadata.STATUS_PAIRED,
                            )
                            app.store.savePairingWithSealedCredential(meta, sealed.encodeCompact())
                        }
                        _uiState.update {
                            it.copy(
                                pairingStatus = PairingUiStatus.Succeeded(deviceId = deviceId, hostId = hostId),
                                pairingForm = it.pairingForm.copy(pairingCode = ""),
                                route = AppRoute.DASHBOARD,
                            )
                        }
                        onPairedSuccess()
                    } catch (_: SecretBoxKeyInvalidatedException) {
                        _uiState.update {
                            it.copy(
                                pairingStatus = PairingUiStatus.Failed(
                                    DeviceErrorCodes.INTERNAL_ERROR,
                                    "Android Keystore encryption key was invalidated. Re-pair or reset app storage.",
                                ),
                            )
                        }
                    } catch (_: Exception) {
                        _uiState.update {
                            it.copy(
                                pairingStatus = PairingUiStatus.Failed(
                                    DeviceErrorCodes.INTERNAL_ERROR,
                                    "Failed to securely store pairing credentials.",
                                ),
                            )
                        }
                    }
                }
            }
        }
    }

    fun setAutoReconnect(enabled: Boolean) {
        viewModelScope.launch {
            val current = _uiState.value.settings
            app.store.updateSettings(current.copy(autoReconnect = enabled))
            _uiState.update { it.copy(settingsMessage = "Auto-reconnect updated.") }
        }
    }

    fun updatePreferredPortInput(value: String) {
        _uiState.update {
            it.copy(
                preferredPortInput = value.filter(Char::isDigit).take(5),
                settingsMessage = null,
            )
        }
    }

    fun savePreferredPort() {
        val port = _uiState.value.preferredPortInput.toIntOrNull()
        if (port == null || !StoreValidation.isValidPort(port)) {
            _uiState.update { it.copy(settingsMessage = "Port must be between 1 and 65535.") }
            return
        }
        viewModelScope.launch {
            val current = _uiState.value.settings
            app.store.updateSettings(CompanionSettings(autoReconnect = current.autoReconnect, preferredPort = port))
            _uiState.update { it.copy(settingsMessage = "Preferred port saved ($port).") }
        }
    }

    fun requestUnpairConfirmation() {
        _uiState.update { it.copy(unpairConfirmOpen = true) }
    }

    fun dismissUnpairConfirmation() {
        _uiState.update { it.copy(unpairConfirmOpen = false) }
    }

    fun confirmUnpair(onStopService: () -> Unit) {
        _uiState.update { it.copy(unpairConfirmOpen = false) }
        onStopService()
        viewModelScope.launch {
            withContext(Dispatchers.IO) {
                app.onStopLocateRequested()
                app.store.clearPairing()
                try {
                    app.secretBox.deleteKey()
                } catch (_: Exception) {
                    // Best-effort cleanup of local AES secret key.
                }
            }
            _uiState.update {
                it.copy(
                    pairingStatus = PairingUiStatus.Idle,
                    pairingForm = it.pairingForm.copy(pairingCode = ""),
                    settingsMessage = "Desktop unpaired and local credentials cleared.",
                    route = AppRoute.DASHBOARD,
                )
            }
        }
    }

    fun stopLocate() {
        app.onStopLocateRequested()
    }

    private fun defaultDeviceName(): String = Build.MODEL?.take(60)?.ifBlank { "Android Phone" } ?: "Android Phone"

    class Factory(private val app: NexusCompanionApp) : ViewModelProvider.Factory {
        @Suppress("UNCHECKED_CAST")
        override fun <T : ViewModel> create(modelClass: Class<T>): T {
            return CompanionViewModel(app) as T
        }
    }
}
