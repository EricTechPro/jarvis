package com.nexus.companion.core.capabilities

import com.nexus.companion.core.protocol.CapabilityIds
import com.nexus.companion.core.protocol.DeviceErrorCodes
import com.nexus.companion.core.protocol.ProtocolConstants
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull

/**
 * Snapshot of current Android permission states.
 * Any permission omitted from [states] defaults to [PermissionState.UNAVAILABLE] (deny-by-default).
 */
data class PermissionSnapshot(
    val states: Map<String, PermissionState> = emptyMap(),
) {
    fun stateFor(permission: String): PermissionState =
        states[permission] ?: PermissionState.UNAVAILABLE

    companion object {
        val EMPTY = PermissionSnapshot(emptyMap())
    }
}

/** Explicit, auditable approval bound to a single command ID and capability. */
data class ApprovalRecord(
    val cmdId: String,
    val capability: String,
    val approved: Boolean,
    val decidedAtMs: Long,
    val decidedBy: String = "user",
)

data class CapabilityRequest(
    val cmdId: String,
    val deviceKind: String,
    val capability: String,
    val params: JsonObject = JsonObject(emptyMap()),
    val approval: ApprovalRecord? = null,
    val nowMs: Long = 0L,
    val approvalMaxAgeMs: Long = DEFAULT_APPROVAL_TTL_MS,
) {
    companion object {
        const val DEFAULT_APPROVAL_TTL_MS = 60_000L
    }
}

sealed interface CapabilityDecision {
    data class Allow(
        val spec: CapabilitySpec,
        val params: JsonObject,
    ) : CapabilityDecision

    data class NeedsPermission(
        val capability: String,
        val missingPermissions: Map<String, PermissionState>,
        val code: String = DeviceErrorCodes.CAPABILITY_DENIED,
        val message: String,
    ) : CapabilityDecision

    data class NeedsApproval(
        val capability: String,
        val riskLevel: CapabilityRiskLevel,
        val code: String = DeviceErrorCodes.APPROVAL_DENIED,
        val message: String,
    ) : CapabilityDecision

    data class Deny(
        val capability: String,
        val code: String,
        val message: String,
    ) : CapabilityDecision
}

/** Tracks safe, explicit permission state transitions (never silently grants a permission). */
object PermissionStateTransitions {
    private val allowedTargets: Map<PermissionState, Set<PermissionState>> = mapOf(
        PermissionState.NOT_REQUIRED to setOf(PermissionState.NOT_REQUIRED),
        PermissionState.NOT_REQUESTED to setOf(
            PermissionState.NOT_REQUESTED,
            PermissionState.GRANTED,
            PermissionState.DENIED,
            PermissionState.DENIED_PERMANENTLY,
            PermissionState.REQUIRES_USER_APPROVAL,
            PermissionState.UNAVAILABLE,
        ),
        PermissionState.DENIED to setOf(
            PermissionState.DENIED,
            PermissionState.GRANTED,
            PermissionState.DENIED_PERMANENTLY,
            PermissionState.REQUIRES_USER_APPROVAL,
            PermissionState.UNAVAILABLE,
        ),
        // Permanently denied may only become GRANTED after explicit user action in OS Settings.
        PermissionState.DENIED_PERMANENTLY to setOf(
            PermissionState.DENIED_PERMANENTLY,
            PermissionState.GRANTED,
            PermissionState.UNAVAILABLE,
        ),
        PermissionState.REQUIRES_USER_APPROVAL to setOf(
            PermissionState.REQUIRES_USER_APPROVAL,
            PermissionState.GRANTED,
            PermissionState.DENIED,
            PermissionState.DENIED_PERMANENTLY,
            PermissionState.UNAVAILABLE,
        ),
        PermissionState.GRANTED to setOf(
            PermissionState.GRANTED,
            PermissionState.DENIED,
            PermissionState.DENIED_PERMANENTLY,
            PermissionState.UNAVAILABLE,
        ),
        PermissionState.UNAVAILABLE to setOf(
            PermissionState.UNAVAILABLE,
            PermissionState.NOT_REQUESTED,
        ),
    )

    fun canTransition(from: PermissionState, to: PermissionState): Boolean =
        to in allowedTargets[from].orEmpty()

    /** Resolves an OS-reported state update safely; invalid transitions default to DENIED or remain unchanged. */
    fun transition(from: PermissionState, to: PermissionState, fromExplicitOsOrUserEvent: Boolean): PermissionState {
        if (to == PermissionState.GRANTED && !fromExplicitOsOrUserEvent) {
            return when (from) {
                PermissionState.GRANTED,
                PermissionState.DENIED_PERMANENTLY,
                PermissionState.UNAVAILABLE,
                -> from
                else -> PermissionState.DENIED
            }
        }
        return if (canTransition(from, to)) to else from
    }
}

/** Strict parameter validator aligned with showcase/tauri/sidecar/device-protocol.mjs PlainParams. */
object CapabilityParamValidator {
    private val LOCATE_MODES = setOf("ring", "vibrate", "both")
    private val MEDIA_ACTIONS = setOf("play", "pause", "toggle", "next", "prev", "volume_up", "volume_down", "mute")
    private val TV_NAV_ACTIONS = setOf("up", "down", "left", "right", "select", "back", "home", "menu")
    private val UNSAFE_APP_CHARS = Regex("[;&|`$<>\\\\'\"]")

    sealed interface Result {
        data class Valid(val params: JsonObject) : Result
        data class Invalid(val message: String) : Result
    }

    fun validate(capability: String, params: JsonObject): Result {
        scanUnsafe(params)?.let { return Result.Invalid(it) }
        return when (capability) {
            CapabilityIds.DEVICE_STATUS, CapabilityIds.DEVICE_REBOOT ->
                if (params.isEmpty()) Result.Valid(params)
                else Result.Invalid("Unexpected parameters for \"$capability\".")

            CapabilityIds.DEVICE_LOCATE -> {
                if (!onlyAllowedKeys(params, setOf("mode"))) {
                    return Result.Invalid("Unexpected parameters for \"device.locate\".")
                }
                val modeEl = params["mode"] ?: return Result.Valid(params)
                val mode = stringValue(modeEl) ?: return Result.Invalid("Invalid locate mode.")
                if (mode !in LOCATE_MODES) Result.Invalid("Invalid locate mode \"$mode\".")
                else Result.Valid(params)
            }

            CapabilityIds.MEDIA_CONTROL -> {
                if (!onlyAllowedKeys(params, setOf("action"))) {
                    return Result.Invalid("Unexpected parameters for \"media.control\".")
                }
                val action = params["action"]?.let(::stringValue)
                    ?: return Result.Invalid("Missing or invalid media action.")
                if (action !in MEDIA_ACTIONS) Result.Invalid("Invalid media action \"$action\".")
                else Result.Valid(params)
            }

            CapabilityIds.APP_OPEN -> {
                if (!onlyAllowedKeys(params, setOf("app"))) {
                    return Result.Invalid("Unexpected parameters for \"app.open\".")
                }
                val app = params["app"]?.let(::stringValue)?.trim()
                    ?: return Result.Invalid("Missing or invalid app identifier.")
                if (app.isEmpty() || app.length > 100 || ProtocolConstants.CONTROL_CHAR_REGEX.containsMatchIn(app) || UNSAFE_APP_CHARS.containsMatchIn(app)) {
                    Result.Invalid("Invalid app name or package ID.")
                } else {
                    Result.Valid(JsonObject(params + ("app" to JsonPrimitive(app))))
                }
            }

            CapabilityIds.TV_NAV -> {
                if (!onlyAllowedKeys(params, setOf("action"))) {
                    return Result.Invalid("Unexpected parameters for \"tv.nav\".")
                }
                val action = params["action"]?.let(::stringValue)
                    ?: return Result.Invalid("Missing or invalid TV navigation action.")
                if (action !in TV_NAV_ACTIONS) Result.Invalid("Invalid TV navigation action \"$action\".")
                else Result.Valid(params)
            }

            CapabilityIds.TV_OPEN_CONTENT -> {
                if (!onlyAllowedKeys(params, setOf("query", "app"))) {
                    return Result.Invalid("Unexpected parameters for \"tv.open_content\".")
                }
                val query = params["query"]?.let(::stringValue)?.trim()
                    ?: return Result.Invalid("Missing or invalid content query.")
                if (query.isEmpty() || query.length > 200 || ProtocolConstants.CONTROL_CHAR_REGEX.containsMatchIn(query)) {
                    return Result.Invalid("Invalid content query.")
                }
                val appEl = params["app"]
                if (appEl != null) {
                    val app = stringValue(appEl)?.trim()
                    if (app.isNullOrEmpty() || app.length > 80 || ProtocolConstants.CONTROL_CHAR_REGEX.containsMatchIn(app)) {
                        return Result.Invalid("Invalid app name.")
                    }
                }
                Result.Valid(params)
            }

            else -> Result.Valid(params)
        }
    }

    private fun onlyAllowedKeys(obj: JsonObject, allowed: Set<String>): Boolean =
        obj.keys.all { it in allowed }

    private fun stringValue(el: JsonElement): String? =
        (el as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull

    private fun scanUnsafe(el: JsonElement, depth: Int = 0): String? {
        if (depth > 6) return "Parameter nesting too deep."
        return when (el) {
            is JsonPrimitive ->
                if (el.isString && ProtocolConstants.PRIVATE_KEY_PEM_REGEX.containsMatchIn(el.content)) {
                    "Private key material is forbidden in parameters."
                } else {
                    null
                }
            is JsonArray -> el.firstNotNullOfOrNull { scanUnsafe(it, depth + 1) }
            is JsonObject -> {
                for ((k, v) in el) {
                    if (k in ProtocolConstants.FORBIDDEN_KEYS) return "Forbidden parameter key \"$k\"."
                    if (ProtocolConstants.SECRET_KEY_REGEX.matches(k)) return "Sensitive parameter key \"$k\" is forbidden."
                    scanUnsafe(v, depth + 1)?.let { return it }
                }
                null
            }
        }
    }
}

/**
 * Central deny-by-default capability & permission evaluator.
 * Checks existence, policy, device compatibility, MVP scope, parameters, permissions, and explicit approvals.
 */
class CapabilityEvaluator(
    private val supportedOnDevice: Set<String>,
    private val enforceMvpScope: Boolean = true,
) {
    fun evaluate(request: CapabilityRequest, permissions: PermissionSnapshot): CapabilityDecision {
        if (!ProtocolConstants.CMD_ID_REGEX.matches(request.cmdId)) {
            return CapabilityDecision.Deny(
                capability = request.capability,
                code = DeviceErrorCodes.INVALID_MESSAGE,
                message = "Invalid command ID.",
            )
        }
        if (request.deviceKind !in ProtocolConstants.DEVICE_KINDS) {
            return CapabilityDecision.Deny(
                capability = request.capability,
                code = DeviceErrorCodes.INVALID_MESSAGE,
                message = "Unsupported device kind \"${request.deviceKind}\".",
            )
        }
        val spec = CapabilityRegistry.specFor(request.capability)
            ?: return CapabilityDecision.Deny(
                capability = request.capability,
                code = DeviceErrorCodes.POLICY_BLOCKED,
                message = "Unknown capability \"${request.capability}\".",
            )
        if (spec.policy == PolicyLevel.BLOCK) {
            return CapabilityDecision.Deny(
                capability = spec.id,
                code = DeviceErrorCodes.POLICY_BLOCKED,
                message = "Capability \"${spec.id}\" is blocked by policy.",
            )
        }
        if (request.deviceKind !in spec.supportedDeviceKinds) {
            return CapabilityDecision.Deny(
                capability = spec.id,
                code = DeviceErrorCodes.CAPABILITY_DENIED,
                message = "Capability \"${spec.id}\" is not supported on \"${request.deviceKind}\".",
            )
        }
        if ((enforceMvpScope && !spec.availableInMvp) || spec.id !in supportedOnDevice) {
            return CapabilityDecision.Deny(
                capability = spec.id,
                code = DeviceErrorCodes.UNSUPPORTED_PRIVILEGE,
                message = "Capability \"${spec.id}\" is not enabled on this companion build.",
            )
        }
        val validParams = when (val p = CapabilityParamValidator.validate(spec.id, request.params)) {
            is CapabilityParamValidator.Result.Invalid -> {
                return CapabilityDecision.Deny(
                    capability = spec.id,
                    code = DeviceErrorCodes.INVALID_MESSAGE,
                    message = p.message,
                )
            }
            is CapabilityParamValidator.Result.Valid -> p.params
        }

        val missing = LinkedHashMap<String, PermissionState>()
        var hasUnavailable = false
        for (perm in spec.requiredPermissions) {
            val state = permissions.stateFor(perm)
            when (state) {
                PermissionState.GRANTED, PermissionState.NOT_REQUIRED -> Unit
                PermissionState.UNAVAILABLE -> {
                    hasUnavailable = true
                    missing[perm] = state
                }
                else -> missing[perm] = state
            }
        }
        if (hasUnavailable) {
            return CapabilityDecision.Deny(
                capability = spec.id,
                code = DeviceErrorCodes.CAPABILITY_DENIED,
                message = "Required permission unavailable for \"${spec.id}\".",
            )
        }
        if (missing.isNotEmpty()) {
            return CapabilityDecision.NeedsPermission(
                capability = spec.id,
                missingPermissions = missing,
                message = "Missing required permission(s) for \"${spec.id}\".",
            )
        }

        if (spec.requiresUserApproval || spec.policy == PolicyLevel.ASK) {
            val approval = request.approval
            if (approval != null && approval.capability == spec.id && approval.cmdId == request.cmdId && !approval.approved) {
                return CapabilityDecision.Deny(
                    capability = spec.id,
                    code = DeviceErrorCodes.APPROVAL_DENIED,
                    message = "User declined \"${spec.id}\".",
                )
            }
            val validApproval = approval != null &&
                approval.approved &&
                approval.capability == spec.id &&
                approval.cmdId == request.cmdId &&
                approval.decidedBy.isNotBlank() &&
                approval.decidedAtMs > 0L &&
                request.nowMs >= approval.decidedAtMs &&
                (request.nowMs - approval.decidedAtMs) <= request.approvalMaxAgeMs
            if (!validApproval) {
                return CapabilityDecision.NeedsApproval(
                    capability = spec.id,
                    riskLevel = spec.riskLevel,
                    message = "Explicit user approval is required for \"${spec.id}\".",
                )
            }
        }

        return CapabilityDecision.Allow(spec = spec, params = validParams)
    }

    /** Computes display availability for UI/status views without executing any capability. */
    fun availabilityFor(capability: String, deviceKind: String, permissions: PermissionSnapshot): CapabilityAvailability {
        val spec = CapabilityRegistry.specFor(capability) ?: return CapabilityAvailability.BLOCKED
        if (spec.policy == PolicyLevel.BLOCK) return CapabilityAvailability.BLOCKED
        if (deviceKind !in spec.supportedDeviceKinds) return CapabilityAvailability.UNAVAILABLE
        if ((enforceMvpScope && !spec.availableInMvp) || spec.id !in supportedOnDevice) {
            return CapabilityAvailability.UNAVAILABLE
        }
        val permStates = spec.requiredPermissions.map { permissions.stateFor(it) }
        if (permStates.any { it == PermissionState.UNAVAILABLE }) return CapabilityAvailability.UNAVAILABLE
        if (permStates.any { it != PermissionState.GRANTED && it != PermissionState.NOT_REQUIRED }) {
            return CapabilityAvailability.REQUIRES_PERMISSION
        }
        if (spec.requiresUserApproval || spec.policy == PolicyLevel.ASK) {
            return CapabilityAvailability.REQUIRES_APPROVAL
        }
        return CapabilityAvailability.AVAILABLE
    }
}

/**
 * Enforces [CapabilityEvaluator] unconditionally before delegating execution.
 * Prevents callers from bypassing capability, permission, parameter, or approval checks.
 */
class GuardedCapabilityExecutor(
    private val evaluator: CapabilityEvaluator,
    private val permissionsProvider: () -> PermissionSnapshot,
    private val delegate: CapabilityExecutor,
) {
    suspend fun execute(request: CapabilityRequest): CapabilityResult {
        return when (val decision = evaluator.evaluate(request, permissionsProvider())) {
            is CapabilityDecision.Allow -> {
                if (decision.spec.id !in delegate.supportedCapabilities) {
                    CapabilityResult.Failure(
                        DeviceErrorCodes.UNSUPPORTED_PRIVILEGE,
                        "Capability \"${decision.spec.id}\" is not implemented on this device.",
                    )
                } else {
                    delegate.execute(decision.spec.id, decision.params)
                }
            }
            is CapabilityDecision.NeedsPermission -> CapabilityResult.Failure(decision.code, decision.message)
            is CapabilityDecision.NeedsApproval -> CapabilityResult.Failure(decision.code, decision.message)
            is CapabilityDecision.Deny -> CapabilityResult.Failure(decision.code, decision.message)
        }
    }
}
