package com.nexus.companion.core.protocol

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AuthProtocolTest {
    @Test
    fun parsesAndRoundTripsAuthHandshakeMessages() {
        val challengeRaw = """{"v":1,"type":"auth_challenge","sessionId":"session_1234567890","nonce":"nonce_abcdefghijklmnop","hostId":"nexus-0123456789abcdef","ts":1798500000000}"""
        val challenge = (NexusAuthCodec.parseAuthChallenge(challengeRaw) as ParseResult.Ok).value
        assertEquals("session_1234567890", challenge.sessionId)
        assertEquals("nonce_abcdefghijklmnop", challenge.nonce)
        assertEquals("nexus-0123456789abcdef", challenge.hostId)

        val authResp = AuthResponseMessage(
            deviceId = "phone-a146b",
            nonce = challenge.nonce,
            deviceToken = "tok_1234567890abcdef_extra",
        )
        val encoded = (NexusAuthCodec.encodeAuthResponse(authResp) as ParseResult.Ok).value
        assertTrue(encoded.contains(""""type":"auth_response""""))
        assertTrue(encoded.contains(""""v":1"""))
        assertFalse(encoded.contains("signature"))

        val authOkRaw = """{"v":1,"type":"auth_ok","sessionId":"session_1234567890","deviceId":"phone-a146b","ts":1798500000001}"""
        val authOk = (NexusAuthCodec.parseAuthOk(authOkRaw) as ParseResult.Ok).value
        assertEquals("phone-a146b", authOk.deviceId)
        assertEquals("session_1234567890", authOk.sessionId)
    }

    @Test
    fun parsesHealthAndPairingDtosStrictly() {
        val fp = "a".repeat(64)
        val health = (NexusAuthCodec.parseHealthResponse(
            """{"ok":true,"protocolVersion":1,"hostId":"nexus-host1234","certFingerprint":"$fp"}""",
        ) as ParseResult.Ok).value
        assertEquals(fp, health.certFingerprint)

        val pairReq = PairingRequest(
            code = "123456",
            displayName = "Galaxy A14",
            kind = "android_phone",
            capabilities = listOf(CapabilityIds.DEVICE_STATUS, CapabilityIds.APP_OPEN),
        )
        val encodedReq = (NexusAuthCodec.encodePairingRequest(pairReq) as ParseResult.Ok).value
        assertTrue(encodedReq.contains(""""code":"123456""""))

        val pairResp = (NexusAuthCodec.parsePairingResponse(
            """{"ok":true,"deviceId":"phone-001","hostId":"nexus-host1234","certFingerprint":"$fp","deviceToken":"secret_token_1234567890"}""",
        ) as ParseResult.Ok).value
        assertTrue(pairResp.ok)
        assertEquals("phone-001", pairResp.deviceId)

        val errResp = (NexusAuthCodec.parsePairingResponse(
            """{"ok":false,"code":"unauthenticated","message":"Invalid pairing code."}""",
        ) as ParseResult.Ok).value
        assertFalse(errResp.ok)
        assertEquals(DeviceErrorCodes.UNAUTHENTICATED, errResp.code)
    }

    @Test
    fun rejectsInvalidTypesVersionsMissingFieldsBadNonceAndBadDeviceId() {
        val badType = NexusAuthCodec.parseAuthChallenge(
            """{"v":1,"type":"auth_ok","sessionId":"session_1234567890","nonce":"nonce_abcdefghijklmnop","hostId":"nexus-1","ts":1}""",
        ) as ParseResult.Err
        assertEquals(DeviceErrorCodes.INVALID_MESSAGE, badType.error.code)

        val badVersion = NexusAuthCodec.parseAuthChallenge(
            """{"v":2,"type":"auth_challenge","sessionId":"session_1234567890","nonce":"nonce_abcdefghijklmnop","hostId":"nexus-1","ts":1}""",
        ) as ParseResult.Err
        assertEquals(DeviceErrorCodes.UNSUPPORTED_VERSION, badVersion.error.code)

        val missingField = NexusAuthCodec.parseAuthOk(
            """{"v":1,"type":"auth_ok","sessionId":"session_1234567890","ts":1}""",
        ) as ParseResult.Err
        assertEquals(DeviceErrorCodes.INVALID_MESSAGE, missingField.error.code)

        val badNonce = NexusAuthCodec.parseAuthChallenge(
            """{"v":1,"type":"auth_challenge","sessionId":"session_1234567890","nonce":"short","hostId":"nexus-1","ts":1}""",
        ) as ParseResult.Err
        assertEquals(DeviceErrorCodes.INVALID_MESSAGE, badNonce.error.code)

        val badDeviceId = NexusAuthCodec.encodeAuthResponse(
            AuthResponseMessage(deviceId = "x", nonce = "nonce_abcdefghijklmnop", deviceToken = "tok_1234567890abcdef"),
        ) as ParseResult.Err
        assertEquals(DeviceErrorCodes.INVALID_MESSAGE, badDeviceId.error.code)

        val noCredential = NexusAuthCodec.encodeAuthResponse(
            AuthResponseMessage(deviceId = "phone-001", nonce = "nonce_abcdefghijklmnop"),
        ) as ParseResult.Err
        assertEquals(DeviceErrorCodes.UNAUTHENTICATED, noCredential.error.code)
    }

    @Test
    fun rejectsMalformedJsonPrivateKeyPemAndOversizedMessages() {
        val malformed = NexusAuthCodec.parseAuthChallenge("{not-json") as ParseResult.Err
        assertEquals(DeviceErrorCodes.INVALID_MESSAGE, malformed.error.code)

        val oversized = NexusAuthCodec.parseAuthOk("x".repeat(ProtocolConstants.MAX_ENVELOPE_BYTES + 1)) as ParseResult.Err
        assertEquals(DeviceErrorCodes.MESSAGE_TOO_LARGE, oversized.error.code)

        val privPem = NexusAuthCodec.validatePairingRequest(
            PairingRequest(
                code = "123456",
                displayName = "Phone",
                kind = "android_phone",
                publicKeyPem = "-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----\n",
            ),
        ) as ParseResult.Err
        assertEquals(DeviceErrorCodes.INVALID_MESSAGE, privPem.error.code)

        assertFalse(DeviceCloseCodes.isRetryable(DeviceCloseCodes.BAD_AUTH))
        assertFalse(DeviceCloseCodes.isRetryable(DeviceCloseCodes.REVOKED))
        assertFalse(DeviceCloseCodes.isRetryable(DeviceCloseCodes.SUPERSEDED))
        assertTrue(DeviceCloseCodes.isRetryable(DeviceCloseCodes.HEARTBEAT_TIMEOUT))
        assertTrue(DeviceCloseCodes.isRetryable(DeviceCloseCodes.HOST_SHUTDOWN))
    }
}
