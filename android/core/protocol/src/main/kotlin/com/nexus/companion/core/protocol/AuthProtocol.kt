package com.nexus.companion.core.protocol

import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull

/**
 * HTTP pairing & WebSocket authentication DTOs matching showcase/tauri/sidecar/device-server.mjs exactly.
 * Kept separate from post-auth DeviceEnvelope because auth_challenge/auth_response/auth_ok are handled
 * prior to entering the authenticated envelope loop (device-server.mjs lines 297-354).
 */
@Serializable
data class HealthResponse(
    val ok: Boolean,
    val protocolVersion: Int,
    val hostId: String,
    val certFingerprint: String,
)

@Serializable
data class PairingRequest(
    val code: String,
    val displayName: String,
    val kind: String,
    val capabilities: List<String> = emptyList(),
    val publicKeyPem: String? = null,
)

@Serializable
data class PairingResponse(
    val ok: Boolean,
    val deviceId: String? = null,
    val hostId: String? = null,
    val certFingerprint: String? = null,
    val deviceToken: String? = null,
    val code: String? = null,
    val message: String? = null,
)

@Serializable
data class AuthChallengeMessage(
    val v: Int = ProtocolConstants.PROTOCOL_VERSION,
    val type: String = TYPE_AUTH_CHALLENGE,
    val sessionId: String,
    val nonce: String,
    val hostId: String,
    val ts: Long,
) {
    companion object {
        const val TYPE_AUTH_CHALLENGE = "auth_challenge"
    }
}

@Serializable
data class AuthResponseMessage(
    val v: Int = ProtocolConstants.PROTOCOL_VERSION,
    val type: String = TYPE_AUTH_RESPONSE,
    val deviceId: String,
    val nonce: String,
    val deviceToken: String? = null,
    val signature: String? = null,
) {
    companion object {
        const val TYPE_AUTH_RESPONSE = "auth_response"
    }
}

@Serializable
data class AuthOkMessage(
    val v: Int = ProtocolConstants.PROTOCOL_VERSION,
    val type: String = TYPE_AUTH_OK,
    val sessionId: String,
    val deviceId: String,
    val ts: Long,
) {
    companion object {
        const val TYPE_AUTH_OK = "auth_ok"
    }
}

/** WebSocket close codes defined in showcase/tauri/sidecar/device-server.mjs. */
object DeviceCloseCodes {
    const val NORMAL = 1000
    const val HOST_SHUTDOWN = 1001
    const val TEXT_ONLY = 1003
    const val MESSAGE_TOO_LARGE = 1009
    const val HEARTBEAT_TIMEOUT = 4000
    const val AUTH_TIMEOUT = 4001
    const val BAD_AUTH = 4002
    const val REVOKED = 4003
    const val SUPERSEDED = 4004

    val NON_RETRYABLE: Set<Int> = setOf(TEXT_ONLY, MESSAGE_TOO_LARGE, BAD_AUTH, REVOKED, SUPERSEDED)

    fun isRetryable(code: Int): Boolean = code !in NON_RETRYABLE
}

/** Strict validation and codec for pairing HTTP bodies and WebSocket auth handshake frames. */
object NexusAuthCodec {
    private val PAIRING_CODE_REGEX = Regex("^[0-9]{6}$")
    private val SHA256_HEX_REGEX = Regex("^[a-fA-F0-9]{64}$")
    private val NONCE_REGEX = Regex("^[a-zA-Z0-9_-]{16,128}$")
    private const val MIN_TOKEN_LEN = 16
    private const val MAX_DISPLAY_NAME_LEN = 60
    private const val MIN_PUBLIC_KEY_PEM_LEN = 32
    private const val MAX_PUBLIC_KEY_PEM_LEN = 2048

    val json: Json = Json {
        ignoreUnknownKeys = false
        encodeDefaults = true
        explicitNulls = false
        isLenient = false
    }

    fun isValidPairingCode(code: String): Boolean = PAIRING_CODE_REGEX.matches(code)

    fun isValidPublicKeyPem(pem: String): Boolean =
        pem.length in MIN_PUBLIC_KEY_PEM_LEN..MAX_PUBLIC_KEY_PEM_LEN &&
            pem.contains("BEGIN PUBLIC KEY") &&
            !pem.contains("PRIVATE KEY", ignoreCase = true)

    fun validatePairingRequest(request: PairingRequest): ParseResult<PairingRequest> {
        if (!isValidPairingCode(request.code)) {
            return err(DeviceErrorCodes.INVALID_MESSAGE, "Pairing code must be exactly 6 digits.")
        }
        val trimmedName = request.displayName.trim()
        if (trimmedName.isEmpty() || trimmedName.length > MAX_DISPLAY_NAME_LEN || ProtocolConstants.CONTROL_CHAR_REGEX.containsMatchIn(trimmedName)) {
            return err(DeviceErrorCodes.INVALID_MESSAGE, "Invalid device display name.")
        }
        if (request.kind !in ProtocolConstants.DEVICE_KINDS) {
            return err(DeviceErrorCodes.INVALID_MESSAGE, "Invalid device kind.")
        }
        if (request.capabilities.any { it !in CapabilityIds.ALL }) {
            return err(DeviceErrorCodes.POLICY_BLOCKED, "Unknown capability in pairing request.")
        }
        if (request.publicKeyPem != null && !isValidPublicKeyPem(request.publicKeyPem)) {
            return err(DeviceErrorCodes.INVALID_MESSAGE, "Invalid public key PEM.")
        }
        return ParseResult.Ok(request.copy(displayName = trimmedName))
    }

    fun encodePairingRequest(request: PairingRequest): ParseResult<String> {
        val valid = validatePairingRequest(request)
        if (valid is ParseResult.Err) return valid
        val text = json.encodeToString((valid as ParseResult.Ok).value)
        return checkSize(text)
    }

    fun parseHealthResponse(raw: String): ParseResult<HealthResponse> {
        val obj = parseObjectWithSize(raw) ?: return err(
            if (raw.toByteArray(Charsets.UTF_8).size > ProtocolConstants.MAX_ENVELOPE_BYTES) {
                DeviceErrorCodes.MESSAGE_TOO_LARGE
            } else {
                DeviceErrorCodes.INVALID_MESSAGE
            },
            "Invalid health response.",
        )
        val parsed = try {
            json.decodeFromJsonElement(HealthResponse.serializer(), obj)
        } catch (_: Exception) {
            return err(DeviceErrorCodes.INVALID_MESSAGE, "Malformed health response.")
        }
        if (parsed.protocolVersion != ProtocolConstants.PROTOCOL_VERSION) {
            return err(DeviceErrorCodes.UNSUPPORTED_VERSION, "Unsupported protocol version \"${parsed.protocolVersion}\".")
        }
        if (parsed.hostId.isBlank() || ProtocolConstants.CONTROL_CHAR_REGEX.containsMatchIn(parsed.hostId)) {
            return err(DeviceErrorCodes.INVALID_MESSAGE, "Invalid hostId.")
        }
        if (!SHA256_HEX_REGEX.matches(parsed.certFingerprint)) {
            return err(DeviceErrorCodes.INVALID_MESSAGE, "Invalid certificate fingerprint.")
        }
        return ParseResult.Ok(parsed)
    }

    fun parsePairingResponse(raw: String): ParseResult<PairingResponse> {
        val obj = parseObjectWithSize(raw) ?: return err(
            if (raw.toByteArray(Charsets.UTF_8).size > ProtocolConstants.MAX_ENVELOPE_BYTES) {
                DeviceErrorCodes.MESSAGE_TOO_LARGE
            } else {
                DeviceErrorCodes.INVALID_MESSAGE
            },
            "Invalid pairing response.",
        )
        val parsed = try {
            json.decodeFromJsonElement(PairingResponse.serializer(), obj)
        } catch (_: Exception) {
            return err(DeviceErrorCodes.INVALID_MESSAGE, "Malformed pairing response.")
        }
        if (parsed.ok) {
            val deviceId = parsed.deviceId
            val hostId = parsed.hostId
            val fp = parsed.certFingerprint
            val tok = parsed.deviceToken
            if (deviceId == null || !ProtocolConstants.DEVICE_ID_REGEX.matches(deviceId)) {
                return err(DeviceErrorCodes.INVALID_MESSAGE, "Missing or invalid deviceId in pairing response.")
            }
            if (hostId.isNullOrBlank() || ProtocolConstants.CONTROL_CHAR_REGEX.containsMatchIn(hostId)) {
                return err(DeviceErrorCodes.INVALID_MESSAGE, "Missing or invalid hostId in pairing response.")
            }
            if (fp == null || !SHA256_HEX_REGEX.matches(fp)) {
                return err(DeviceErrorCodes.INVALID_MESSAGE, "Missing or invalid certFingerprint in pairing response.")
            }
            if (tok == null || tok.length < MIN_TOKEN_LEN) {
                return err(DeviceErrorCodes.INVALID_MESSAGE, "Missing or invalid deviceToken in pairing response.")
            }
        }
        return ParseResult.Ok(parsed)
    }

    fun parseAuthChallenge(raw: String): ParseResult<AuthChallengeMessage> {
        val obj = parseVersionedFrame(raw, AuthChallengeMessage.TYPE_AUTH_CHALLENGE)
        if (obj is ParseResult.Err) return obj
        val msg = try {
            json.decodeFromJsonElement(AuthChallengeMessage.serializer(), (obj as ParseResult.Ok).value)
        } catch (_: Exception) {
            return err(DeviceErrorCodes.INVALID_MESSAGE, "Malformed auth_challenge message.")
        }
        if (!ProtocolConstants.SESSION_ID_REGEX.matches(msg.sessionId)) {
            return err(DeviceErrorCodes.INVALID_MESSAGE, "Invalid sessionId in auth_challenge.")
        }
        if (!NONCE_REGEX.matches(msg.nonce)) {
            return err(DeviceErrorCodes.INVALID_MESSAGE, "Invalid nonce in auth_challenge.")
        }
        if (msg.hostId.isBlank() || ProtocolConstants.CONTROL_CHAR_REGEX.containsMatchIn(msg.hostId)) {
            return err(DeviceErrorCodes.INVALID_MESSAGE, "Invalid hostId in auth_challenge.")
        }
        if (msg.ts <= 0L) {
            return err(DeviceErrorCodes.INVALID_MESSAGE, "Timestamp must be positive.")
        }
        return ParseResult.Ok(msg)
    }

    fun encodeAuthResponse(msg: AuthResponseMessage): ParseResult<String> {
        if (msg.v != ProtocolConstants.PROTOCOL_VERSION || msg.type != AuthResponseMessage.TYPE_AUTH_RESPONSE) {
            return err(DeviceErrorCodes.INVALID_MESSAGE, "Invalid auth_response header.")
        }
        if (!ProtocolConstants.DEVICE_ID_REGEX.matches(msg.deviceId)) {
            return err(DeviceErrorCodes.INVALID_MESSAGE, "Invalid deviceId in auth_response.")
        }
        if (!NONCE_REGEX.matches(msg.nonce)) {
            return err(DeviceErrorCodes.INVALID_MESSAGE, "Invalid nonce in auth_response.")
        }
        val hasToken = !msg.deviceToken.isNullOrEmpty()
        val hasSig = !msg.signature.isNullOrEmpty()
        if (!hasToken && !hasSig) {
            return err(DeviceErrorCodes.UNAUTHENTICATED, "auth_response requires deviceToken or signature.")
        }
        if (hasToken && msg.deviceToken!!.length < MIN_TOKEN_LEN) {
            return err(DeviceErrorCodes.INVALID_MESSAGE, "Invalid deviceToken length.")
        }
        return checkSize(json.encodeToString(msg))
    }

    fun parseAuthOk(raw: String): ParseResult<AuthOkMessage> {
        val obj = parseVersionedFrame(raw, AuthOkMessage.TYPE_AUTH_OK)
        if (obj is ParseResult.Err) return obj
        val msg = try {
            json.decodeFromJsonElement(AuthOkMessage.serializer(), (obj as ParseResult.Ok).value)
        } catch (_: Exception) {
            return err(DeviceErrorCodes.INVALID_MESSAGE, "Malformed auth_ok message.")
        }
        if (!ProtocolConstants.SESSION_ID_REGEX.matches(msg.sessionId)) {
            return err(DeviceErrorCodes.INVALID_MESSAGE, "Invalid sessionId in auth_ok.")
        }
        if (!ProtocolConstants.DEVICE_ID_REGEX.matches(msg.deviceId)) {
            return err(DeviceErrorCodes.INVALID_MESSAGE, "Invalid deviceId in auth_ok.")
        }
        if (msg.ts <= 0L) {
            return err(DeviceErrorCodes.INVALID_MESSAGE, "Timestamp must be positive.")
        }
        return ParseResult.Ok(msg)
    }

    private fun parseObjectWithSize(raw: String): JsonObject? {
        if (raw.toByteArray(Charsets.UTF_8).size > ProtocolConstants.MAX_ENVELOPE_BYTES) return null
        return try {
            json.parseToJsonElement(raw) as? JsonObject
        } catch (_: Exception) {
            null
        }
    }

    private fun parseVersionedFrame(raw: String, expectedType: String): ParseResult<JsonObject> {
        if (raw.toByteArray(Charsets.UTF_8).size > ProtocolConstants.MAX_ENVELOPE_BYTES) {
            return err(DeviceErrorCodes.MESSAGE_TOO_LARGE, "Message exceeds ${ProtocolConstants.MAX_ENVELOPE_BYTES} bytes.")
        }
        val obj = try {
            json.parseToJsonElement(raw) as? JsonObject
                ?: return err(DeviceErrorCodes.INVALID_MESSAGE, "Message must be a JSON object.")
        } catch (_: Exception) {
            return err(DeviceErrorCodes.INVALID_MESSAGE, "Malformed JSON message.")
        }
        val versionPrimitive = obj["v"] as? JsonPrimitive
        val version = versionPrimitive?.takeIf { !it.isString }?.intOrNull
        if (version != ProtocolConstants.PROTOCOL_VERSION) {
            val shown = versionPrimitive?.contentOrNull ?: "missing"
            return err(DeviceErrorCodes.UNSUPPORTED_VERSION, "Unsupported protocol version \"$shown\".")
        }
        val typePrimitive = obj["type"] as? JsonPrimitive
        val type = typePrimitive?.takeIf { it.isString }?.contentOrNull
        if (type != expectedType) {
            return err(DeviceErrorCodes.INVALID_MESSAGE, "Expected message type \"$expectedType\" but got \"${type ?: "missing"}\".")
        }
        return ParseResult.Ok(obj)
    }

    private fun checkSize(text: String): ParseResult<String> {
        if (text.toByteArray(Charsets.UTF_8).size > ProtocolConstants.MAX_ENVELOPE_BYTES) {
            return err(DeviceErrorCodes.MESSAGE_TOO_LARGE, "Message exceeds ${ProtocolConstants.MAX_ENVELOPE_BYTES} bytes.")
        }
        return ParseResult.Ok(text)
    }

    private fun err(code: String, message: String) = ParseResult.Err(ProtocolError(code, message))
}
