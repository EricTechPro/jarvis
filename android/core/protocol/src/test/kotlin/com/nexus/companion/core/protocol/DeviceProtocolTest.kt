package com.nexus.companion.core.protocol

import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class DeviceProtocolTest {
    private fun fixture(name: String): String =
        checkNotNull(javaClass.classLoader?.getResourceAsStream("fixtures/$name")) { "Missing fixture: $name" }
            .bufferedReader(Charsets.UTF_8)
            .use { it.readText() }

    @Test
    fun parsesCommandFixtureAndPreservesFieldNames() {
        val result = NexusProtocolJson.parse(fixture("command_app_open.json"))
        assertTrue(result is ParseResult.Ok)
        val env = (result as ParseResult.Ok).value as CommandEnvelope
        assertEquals(ProtocolConstants.PROTOCOL_VERSION, env.v)
        assertEquals("cmd-00000001", env.cmdId)
        assertEquals("session_abc123456789", env.sessionId)
        assertEquals(1L, env.seq)
        assertEquals("phone-2", env.targetDeviceId)
        assertEquals(CapabilityIds.APP_OPEN, env.capability)
        assertEquals("YouTube", env.params["app"]?.jsonPrimitive?.content)

        val encoded = (NexusProtocolJson.encode(env) as ParseResult.Ok).value
        val obj = NexusProtocolJson.json.parseToJsonElement(encoded).jsonObject
        assertEquals("command", obj["type"]?.jsonPrimitive?.content)
        assertEquals("1", obj["v"]?.jsonPrimitive?.content)
    }

    @Test
    fun parsesResponseCancelAndHeartbeatFixtures() {
        val resp = (NexusProtocolJson.parse(fixture("response_ok.json")) as ParseResult.Ok).value as ResponseEnvelope
        assertTrue(resp.ok)
        assertEquals("done", resp.status)
        assertEquals("phone-2", resp.deviceId)

        val cancel = (NexusProtocolJson.parse(fixture("cancel.json")) as ParseResult.Ok).value as CancelEnvelope
        assertEquals("cmd-00000001", cancel.cmdId)

        val hb = (NexusProtocolJson.parse(fixture("heartbeat_online.json")) as ParseResult.Ok).value as HeartbeatEnvelope
        assertEquals("tv-living", hb.deviceId)
        assertEquals("online", hb.status)
    }

    @Test
    fun rejectsMalformedUnknownVersionAndUnknownCapability() {
        val malformed = NexusProtocolJson.parse("{bad json") as ParseResult.Err
        assertEquals(DeviceErrorCodes.INVALID_MESSAGE, malformed.error.code)

        val badVersion = NexusProtocolJson.parse("""{"v":99,"type":"heartbeat","ts":100,"deviceId":"phone-2"}""") as ParseResult.Err
        assertEquals(DeviceErrorCodes.UNSUPPORTED_VERSION, badVersion.error.code)

        val badCap = NexusProtocolJson.parse(
            """{"v":1,"type":"command","cmdId":"cmd-123456","ts":100,"seq":1,"targetDeviceId":"phone-2","capability":"shell.exec","params":{}}""",
        ) as ParseResult.Err
        assertEquals(DeviceErrorCodes.POLICY_BLOCKED, badCap.error.code)

        val unknownType = NexusProtocolJson.parse("""{"v":1,"type":"unknown","ts":100}""") as ParseResult.Err
        assertEquals(DeviceErrorCodes.INVALID_MESSAGE, unknownType.error.code)
    }

    @Test
    fun rejectsForbiddenAndSecretKeysAndPrivateKeyMaterial() {
        val proto = NexusProtocolJson.parse(
            """{"v":1,"type":"command","cmdId":"cmd-123456","ts":100,"seq":1,"targetDeviceId":"phone-2","capability":"app.open","params":{"app":"YouTube","__proto__":{}}}""",
        ) as ParseResult.Err
        assertEquals(DeviceErrorCodes.INVALID_MESSAGE, proto.error.code)

        val secret = NexusProtocolJson.parse(
            """{"v":1,"type":"command","cmdId":"cmd-123456","ts":100,"seq":1,"targetDeviceId":"phone-2","capability":"app.open","params":{"app":"YouTube","apiKey":"fake"}}""",
        ) as ParseResult.Err
        assertEquals(DeviceErrorCodes.INVALID_MESSAGE, secret.error.code)

        val privKey = NexusProtocolJson.parse(
            """{"v":1,"type":"response","cmdId":"cmd-123456","ts":100,"deviceId":"phone-2","ok":false,"status":"err","message":"-----BEGIN PRIVATE KEY-----"}""",
        ) as ParseResult.Err
        assertEquals(DeviceErrorCodes.INVALID_MESSAGE, privKey.error.code)
    }

    @Test
    fun enforcesUtf8MaxEnvelopeSizeOf16384Bytes() {
        // Multi-byte UTF-8 character (3 bytes each) exceeding 16,384 bytes even when char count < 16,384.
        val multiByte = "अ".repeat(6000) // 18,000 UTF-8 bytes
        val env = ResponseEnvelope(
            cmdId = "cmd-utf8-001",
            ts = 1_798_500_000_000L,
            deviceId = "phone-2",
            ok = true,
            status = "done",
            message = "ok",
            data = buildJsonObject { put("text", multiByte) },
        )
        val encoded = NexusProtocolJson.encode(env) as ParseResult.Err
        assertEquals(DeviceErrorCodes.MESSAGE_TOO_LARGE, encoded.error.code)

        val rawTooBig = "x".repeat(ProtocolConstants.MAX_ENVELOPE_BYTES + 1)
        val parsed = NexusProtocolJson.parse(rawTooBig) as ParseResult.Err
        assertEquals(DeviceErrorCodes.MESSAGE_TOO_LARGE, parsed.error.code)
    }

    @Test
    fun roundTripsValidUtf8Envelope() {
        val env = ResponseEnvelope(
            cmdId = "cmd-utf8-002",
            ts = 1_798_500_000_000L,
            deviceId = "tv-living",
            ok = true,
            status = "done",
            message = "नमस्ते TMKOC",
        )
        val encoded = (NexusProtocolJson.encode(env) as ParseResult.Ok).value
        val decoded = (NexusProtocolJson.parse(encoded) as ParseResult.Ok).value as ResponseEnvelope
        assertEquals("नमस्ते TMKOC", decoded.message)
    }
}
