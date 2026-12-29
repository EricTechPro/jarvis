package com.nexus.companion.core.protocol

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put

/** Protocol constants kept strictly aligned with showcase/tauri/sidecar/device-protocol.mjs. */
object ProtocolConstants {
    const val PROTOCOL_VERSION = 1
    const val DEFAULT_COMMAND_TIMEOUT_MS = 15_000L
    const val MAX_ENVELOPE_BYTES = 16_384
    const val MAX_TIMESTAMP_SKEW_MS = 60_000L

    val DEVICE_KINDS = setOf("android_phone", "android_tv")
    val HEARTBEAT_STATUSES = setOf("online", "busy", "sleep")

    val FORBIDDEN_KEYS = setOf("__proto__", "constructor", "prototype")
    val SECRET_KEY_REGEX = Regex(
        "^(?:private_?key(?:_?pem)?|secret|token|auth_?token|bearer|api_?key|access_?token|refresh_?token|credential|credentials|adc|google_?auth_?options|vertex_?project|gemini_?api_?key|pairing_?code|nonce|signature|password|passphrase)$",
        RegexOption.IGNORE_CASE,
    )
    val PRIVATE_KEY_PEM_REGEX = Regex("-----BEGIN [A-Z ]*PRIVATE KEY-----", RegexOption.IGNORE_CASE)
    val DEVICE_ID_REGEX = Regex("^[a-zA-Z0-9][a-zA-Z0-9_-]{3,63}$")
    val CMD_ID_REGEX = Regex("^[a-zA-Z0-9_-]{8,64}$")
    val SESSION_ID_REGEX = Regex("^[a-zA-Z0-9_-]{12,64}$")
    val CONTROL_CHAR_REGEX = Regex("[\\u0000-\\u001f\\u007f]")
}

object DeviceErrorCodes {
    const val INVALID_MESSAGE = "invalid_message"
    const val MESSAGE_TOO_LARGE = "message_too_large"
    const val UNSUPPORTED_VERSION = "unsupported_version"
    const val REPLAY_DETECTED = "replay_detected"
    const val UNAUTHENTICATED = "unauthenticated"
    const val DEVICE_NOT_FOUND = "device_not_found"
    const val AMBIGUOUS_TARGET = "ambiguous_target"
    const val DEVICE_REVOKED = "device_revoked"
    const val DEVICE_OFFLINE = "device_offline"
    const val DEVICE_UNAUTHORIZED = "device_unauthorized"
    const val ADB_NOT_FOUND = "adb_not_found"
    const val CAPABILITY_DENIED = "capability_denied"
    const val POLICY_BLOCKED = "policy_blocked"
    const val APPROVAL_DENIED = "approval_denied"
    const val UNSUPPORTED_PRIVILEGE = "unsupported_privilege"
    const val COMMAND_TIMEOUT = "command_timeout"
    const val COMMAND_CANCELLED = "command_cancelled"
    const val INTERNAL_ERROR = "internal_error"
}

/** Exact capability IDs defined in device-protocol.mjs (no arbitrary shell execution capability). */
object CapabilityIds {
    const val DEVICE_STATUS = "device.status"
    const val DEVICE_LOCATE = "device.locate"
    const val MEDIA_CONTROL = "media.control"
    const val APP_OPEN = "app.open"
    const val TV_OPEN_CONTENT = "tv.open_content"
    const val TV_NAV = "tv.nav"
    const val PHONE_CALL = "phone.call"
    const val TV_POWER_OFF = "tv.power_off"
    const val FILE_TRANSFER = "file.transfer"
    const val SCREEN_MIRROR = "screen.mirror"
    const val DEVICE_REBOOT = "device.reboot"

    val ALL = setOf(
        DEVICE_STATUS,
        DEVICE_LOCATE,
        MEDIA_CONTROL,
        APP_OPEN,
        TV_OPEN_CONTENT,
        TV_NAV,
        PHONE_CALL,
        TV_POWER_OFF,
        FILE_TRANSFER,
        SCREEN_MIRROR,
        DEVICE_REBOOT,
    )
}

@Serializable
data class ProtocolError(
    val code: String,
    val message: String,
)

@Serializable
sealed interface DeviceEnvelope {
    val v: Int
    val ts: Long
}

@Serializable
@SerialName("command")
data class CommandEnvelope(
    override val v: Int = ProtocolConstants.PROTOCOL_VERSION,
    val cmdId: String,
    val sessionId: String? = null,
    override val ts: Long,
    val seq: Long,
    val targetDeviceId: String,
    val capability: String,
    val params: JsonObject = buildJsonObject {},
) : DeviceEnvelope

@Serializable
@SerialName("cancel")
data class CancelEnvelope(
    override val v: Int = ProtocolConstants.PROTOCOL_VERSION,
    val cmdId: String,
    val sessionId: String? = null,
    override val ts: Long,
) : DeviceEnvelope

@Serializable
@SerialName("response")
data class ResponseEnvelope(
    override val v: Int = ProtocolConstants.PROTOCOL_VERSION,
    val cmdId: String,
    val sessionId: String? = null,
    override val ts: Long,
    val deviceId: String,
    val ok: Boolean,
    val status: String,
    val message: String,
    val errorCode: String? = null,
    val data: JsonObject? = null,
) : DeviceEnvelope

@Serializable
@SerialName("heartbeat")
data class HeartbeatEnvelope(
    override val v: Int = ProtocolConstants.PROTOCOL_VERSION,
    val sessionId: String? = null,
    override val ts: Long,
    val deviceId: String,
    val status: String? = null,
) : DeviceEnvelope

sealed interface ParseResult<out T> {
    data class Ok<T>(val value: T) : ParseResult<T>
    data class Err(val error: ProtocolError) : ParseResult<Nothing>
}

object NexusProtocolJson {
    val json: Json = Json {
        classDiscriminator = "type"
        ignoreUnknownKeys = false
        encodeDefaults = true
        explicitNulls = false
        isLenient = false
    }

    fun encode(envelope: DeviceEnvelope): ParseResult<String> {
        val text = json.encodeToString<DeviceEnvelope>(envelope)
        if (text.toByteArray(Charsets.UTF_8).size > ProtocolConstants.MAX_ENVELOPE_BYTES) {
            return ParseResult.Err(
                ProtocolError(
                    DeviceErrorCodes.MESSAGE_TOO_LARGE,
                    "Envelope exceeds ${ProtocolConstants.MAX_ENVELOPE_BYTES} bytes.",
                ),
            )
        }
        return ParseResult.Ok(text)
    }

    fun parse(raw: String, maxBytes: Int = ProtocolConstants.MAX_ENVELOPE_BYTES): ParseResult<DeviceEnvelope> {
        if (raw.toByteArray(Charsets.UTF_8).size > maxBytes) {
            return ParseResult.Err(
                ProtocolError(DeviceErrorCodes.MESSAGE_TOO_LARGE, "Envelope exceeds $maxBytes bytes."),
            )
        }
        val element = try {
            json.parseToJsonElement(raw)
        } catch (_: Exception) {
            return ParseResult.Err(ProtocolError(DeviceErrorCodes.INVALID_MESSAGE, "Malformed JSON envelope."))
        }
        val obj = element as? JsonObject
            ?: return ParseResult.Err(ProtocolError(DeviceErrorCodes.INVALID_MESSAGE, "Envelope must be a JSON object."))

        val versionPrimitive = obj["v"] as? JsonPrimitive
        val version = versionPrimitive?.takeIf { !it.isString }?.intOrNull
        if (version != ProtocolConstants.PROTOCOL_VERSION) {
            val shown = versionPrimitive?.contentOrNull ?: "missing"
            return ParseResult.Err(
                ProtocolError(DeviceErrorCodes.UNSUPPORTED_VERSION, "Unsupported protocol version \"$shown\"."),
            )
        }

        scanUnsafe(obj)?.let { msg ->
            return ParseResult.Err(ProtocolError(DeviceErrorCodes.INVALID_MESSAGE, msg))
        }

        val envelope = try {
            json.decodeFromJsonElement(DeviceEnvelope.serializer(), obj)
        } catch (e: Exception) {
            return ParseResult.Err(
                ProtocolError(DeviceErrorCodes.INVALID_MESSAGE, e.message ?: "Invalid envelope."),
            )
        }

        return validateEnvelope(envelope)
    }

    private fun validateEnvelope(env: DeviceEnvelope): ParseResult<DeviceEnvelope> {
        if (env.ts <= 0L) {
            return err(DeviceErrorCodes.INVALID_MESSAGE, "Timestamp must be positive.")
        }
        return when (env) {
            is CommandEnvelope -> {
                if (!ProtocolConstants.CMD_ID_REGEX.matches(env.cmdId)) {
                    return err(DeviceErrorCodes.INVALID_MESSAGE, "Invalid command ID.")
                }
                if (env.sessionId != null && !ProtocolConstants.SESSION_ID_REGEX.matches(env.sessionId)) {
                    return err(DeviceErrorCodes.INVALID_MESSAGE, "Invalid session ID.")
                }
                if (env.seq < 1L) {
                    return err(DeviceErrorCodes.INVALID_MESSAGE, "Sequence must be >= 1.")
                }
                if (!ProtocolConstants.DEVICE_ID_REGEX.matches(env.targetDeviceId)) {
                    return err(DeviceErrorCodes.INVALID_MESSAGE, "Invalid target device ID.")
                }
                if (env.capability !in CapabilityIds.ALL) {
                    return err(DeviceErrorCodes.POLICY_BLOCKED, "Unknown capability \"${env.capability}\".")
                }
                ParseResult.Ok(env)
            }
            is CancelEnvelope -> {
                if (!ProtocolConstants.CMD_ID_REGEX.matches(env.cmdId)) {
                    return err(DeviceErrorCodes.INVALID_MESSAGE, "Invalid command ID.")
                }
                if (env.sessionId != null && !ProtocolConstants.SESSION_ID_REGEX.matches(env.sessionId)) {
                    return err(DeviceErrorCodes.INVALID_MESSAGE, "Invalid session ID.")
                }
                ParseResult.Ok(env)
            }
            is ResponseEnvelope -> {
                if (!ProtocolConstants.CMD_ID_REGEX.matches(env.cmdId)) {
                    return err(DeviceErrorCodes.INVALID_MESSAGE, "Invalid command ID.")
                }
                if (!ProtocolConstants.DEVICE_ID_REGEX.matches(env.deviceId)) {
                    return err(DeviceErrorCodes.INVALID_MESSAGE, "Invalid device ID.")
                }
                if (env.status.isBlank() || env.status.length > 40 || ProtocolConstants.CONTROL_CHAR_REGEX.containsMatchIn(env.status)) {
                    return err(DeviceErrorCodes.INVALID_MESSAGE, "Invalid response status.")
                }
                if (env.message.length > 500 || ProtocolConstants.CONTROL_CHAR_REGEX.containsMatchIn(env.message)) {
                    return err(DeviceErrorCodes.INVALID_MESSAGE, "Invalid response message.")
                }
                if (env.errorCode != null && env.errorCode.length > 40) {
                    return err(DeviceErrorCodes.INVALID_MESSAGE, "Invalid errorCode.")
                }
                ParseResult.Ok(env)
            }
            is HeartbeatEnvelope -> {
                if (!ProtocolConstants.DEVICE_ID_REGEX.matches(env.deviceId)) {
                    return err(DeviceErrorCodes.INVALID_MESSAGE, "Invalid device ID.")
                }
                if (env.sessionId != null && !ProtocolConstants.SESSION_ID_REGEX.matches(env.sessionId)) {
                    return err(DeviceErrorCodes.INVALID_MESSAGE, "Invalid session ID.")
                }
                if (env.status != null && env.status !in ProtocolConstants.HEARTBEAT_STATUSES) {
                    return err(DeviceErrorCodes.INVALID_MESSAGE, "Invalid heartbeat status.")
                }
                ParseResult.Ok(env)
            }
        }
    }

    private fun scanUnsafe(el: JsonElement, path: String = "$", depth: Int = 0, maxDepth: Int = 6): String? {
        if (depth > maxDepth) return "Nesting too deep at $path."
        return when (el) {
            is JsonPrimitive -> {
                if (el.isString && ProtocolConstants.PRIVATE_KEY_PEM_REGEX.containsMatchIn(el.content)) {
                    "Private key material is forbidden at $path."
                } else {
                    null
                }
            }
            is JsonArray -> {
                el.forEachIndexed { idx, child ->
                    scanUnsafe(child, "$path[$idx]", depth + 1, maxDepth)?.let { return it }
                }
                null
            }
            is JsonObject -> {
                for ((k, v) in el) {
                    if (k in ProtocolConstants.FORBIDDEN_KEYS) return "Forbidden key \"$k\" at $path."
                    if (ProtocolConstants.SECRET_KEY_REGEX.matches(k)) return "Sensitive field \"$k\" is forbidden at $path."
                    scanUnsafe(v, "$path.$k", depth + 1, maxDepth)?.let { return it }
                }
                null
            }
        }
    }

    private fun err(code: String, message: String) = ParseResult.Err(ProtocolError(code, message))
}
