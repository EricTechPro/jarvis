package com.nexus.companion.core.network

import com.nexus.companion.core.crypto.CertificateFingerprint
import com.nexus.companion.core.protocol.DeviceErrorCodes
import com.nexus.companion.core.protocol.HealthResponse
import com.nexus.companion.core.protocol.NexusAuthCodec
import com.nexus.companion.core.protocol.PairingRequest
import com.nexus.companion.core.protocol.PairingResponse
import com.nexus.companion.core.protocol.ParseResult
import java.io.IOException
import javax.net.ssl.SSLHandshakeException
import javax.net.ssl.SSLPeerUnverifiedException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody

sealed interface PairingResult<out T> {
    data class Ok<T>(val value: T) : PairingResult<T>
    data class Err(val code: String, val message: String, val httpStatus: Int? = null) : PairingResult<Nothing>
}

/**
 * HTTPS pairing client for the existing desktop endpoints (`GET /health`, `POST /pair`).
 * Always uses [PinnedTls] so pairing codes are never transmitted to an unverified host.
 */
class PairingClient(
    private val clientFactory: (String) -> OkHttpClient = { fp ->
        PinnedTls.createPinnedClient(
            expectedFingerprintHex = fp,
            connectTimeoutMs = 10_000L,
            readTimeoutMs = 15_000L,
            writeTimeoutMs = 10_000L,
            pingIntervalMs = 0L,
        )
    },
) {
    suspend fun fetchHealth(endpoint: NexusEndpoint): PairingResult<HealthResponse> = withContext(Dispatchers.IO) {
        val fp = endpoint.hostCertFingerprint?.let(CertificateFingerprint::normalizeHex)
            ?: return@withContext PairingResult.Err(
                DeviceErrorCodes.UNAUTHENTICATED,
                "A pinned host certificate fingerprint is required.",
            )
        if (!endpoint.isValid()) {
            return@withContext PairingResult.Err(DeviceErrorCodes.INVALID_MESSAGE, "Invalid host endpoint.")
        }
        val client = try {
            clientFactory(fp)
        } catch (e: IllegalArgumentException) {
            return@withContext PairingResult.Err(DeviceErrorCodes.INVALID_MESSAGE, e.message ?: "Invalid TLS pin.")
        }
        val url = "https://${formatHostForUrl(endpoint.host)}:${endpoint.port}/health"
        val request = Request.Builder().url(url).get().build()
        execute(client, request) { body, status ->
            if (status !in 200..299) {
                PairingResult.Err(DeviceErrorCodes.DEVICE_OFFLINE, "Health check failed (HTTP $status).", status)
            } else {
                when (val parsed = NexusAuthCodec.parseHealthResponse(body)) {
                    is ParseResult.Err -> PairingResult.Err(parsed.error.code, parsed.error.message, status)
                    is ParseResult.Ok -> {
                        if (!CertificateFingerprint.matchesHex(fp, parsed.value.certFingerprint)) {
                            PairingResult.Err(
                                DeviceErrorCodes.UNAUTHENTICATED,
                                "Health certificate fingerprint did not match the pinned host.",
                                status,
                            )
                        } else {
                            PairingResult.Ok(parsed.value)
                        }
                    }
                }
            }
        }
    }

    /**
     * Verifies `GET /health` against the pinned certificate before submitting `POST /pair`.
     * Pairing codes are never included in returned error messages.
     */
    suspend fun pair(endpoint: NexusEndpoint, request: PairingRequest): PairingResult<PairingResponse> =
        withContext(Dispatchers.IO) {
            val fp = endpoint.hostCertFingerprint?.let(CertificateFingerprint::normalizeHex)
                ?: return@withContext PairingResult.Err(
                    DeviceErrorCodes.UNAUTHENTICATED,
                    "A pinned host certificate fingerprint is required before pairing.",
                )
            val encodedReq = when (val enc = NexusAuthCodec.encodePairingRequest(request)) {
                is ParseResult.Err -> return@withContext PairingResult.Err(enc.error.code, enc.error.message)
                is ParseResult.Ok -> enc.value
            }

            when (val health = fetchHealth(endpoint)) {
                is PairingResult.Err -> return@withContext health
                is PairingResult.Ok -> Unit
            }

            val client = clientFactory(fp)
            val url = "https://${formatHostForUrl(endpoint.host)}:${endpoint.port}/pair"
            val httpReq = Request.Builder()
                .url(url)
                .post(encodedReq.toRequestBody(JSON_MEDIA_TYPE))
                .build()
            execute(client, httpReq) { body, status ->
                when (val parsed = NexusAuthCodec.parsePairingResponse(body)) {
                    is ParseResult.Err -> PairingResult.Err(parsed.error.code, parsed.error.message, status)
                    is ParseResult.Ok -> {
                        val resp = parsed.value
                        if (!resp.ok || status !in 200..299) {
                            PairingResult.Err(
                                code = resp.code ?: DeviceErrorCodes.UNAUTHENTICATED,
                                message = resp.message ?: "Pairing rejected (HTTP $status).",
                                httpStatus = status,
                            )
                        } else if (!CertificateFingerprint.matchesHex(fp, resp.certFingerprint ?: "")) {
                            PairingResult.Err(
                                code = DeviceErrorCodes.UNAUTHENTICATED,
                                message = "Pairing response certificate fingerprint mismatch.",
                                httpStatus = status,
                            )
                        } else {
                            PairingResult.Ok(resp)
                        }
                    }
                }
            }
        }

    private fun <T> execute(
        client: OkHttpClient,
        request: Request,
        handler: (body: String, httpStatus: Int) -> PairingResult<T>,
    ): PairingResult<T> {
        return try {
            client.newCall(request).execute().use { response ->
                val text = response.body?.string().orEmpty()
                handler(text, response.code)
            }
        } catch (e: SSLHandshakeException) {
            PairingResult.Err(DeviceErrorCodes.UNAUTHENTICATED, "TLS certificate pinning verification failed.")
        } catch (e: SSLPeerUnverifiedException) {
            PairingResult.Err(DeviceErrorCodes.UNAUTHENTICATED, "Host TLS identity verification failed.")
        } catch (e: IOException) {
            PairingResult.Err(DeviceErrorCodes.DEVICE_OFFLINE, e.message ?: "Network error contacting Nexus host.")
        }
    }

    private companion object {
        val JSON_MEDIA_TYPE = "application/json; charset=utf-8".toMediaType()

        fun formatHostForUrl(host: String): String {
            val trimmed = host.trim()
            return if (trimmed.contains(':') && !trimmed.startsWith("[")) "[$trimmed]" else trimmed
        }
    }
}
