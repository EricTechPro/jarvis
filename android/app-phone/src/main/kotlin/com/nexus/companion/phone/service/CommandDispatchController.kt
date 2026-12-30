package com.nexus.companion.phone.service

import com.nexus.companion.core.capabilities.CapabilityRequest
import com.nexus.companion.core.capabilities.CapabilityResult
import com.nexus.companion.core.capabilities.GuardedCapabilityExecutor
import com.nexus.companion.core.protocol.CancelEnvelope
import com.nexus.companion.core.protocol.CommandEnvelope
import com.nexus.companion.core.protocol.DeviceEnvelope
import com.nexus.companion.core.protocol.DeviceErrorCodes
import com.nexus.companion.core.protocol.ResponseEnvelope
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/**
 * Pure coroutine command dispatcher sitting between [com.nexus.companion.core.network.DeviceTransport]
 * and [GuardedCapabilityExecutor]. Tracks in-flight jobs by cmdId so CancelEnvelope cancels cleanly.
 */
class CommandDispatchController(
    private val deviceId: String,
    private val deviceKind: String = "android_phone",
    private val guardedExecutor: GuardedCapabilityExecutor,
    private val sendResponse: suspend (ResponseEnvelope) -> Unit,
    private val scope: CoroutineScope,
    private val onCancelLocate: (cmdId: String) -> Unit = {},
    private val nowMs: () -> Long = System::currentTimeMillis,
) {
    private val inFlight = ConcurrentHashMap<String, Job>()

    fun activeCommandCount(): Int = inFlight.size

    fun handleEnvelope(envelope: DeviceEnvelope) {
        when (envelope) {
            is CommandEnvelope -> handleCommand(envelope)
            is CancelEnvelope -> handleCancel(envelope)
            else -> Unit
        }
    }

    private fun handleCommand(cmd: CommandEnvelope) {
        if (cmd.targetDeviceId != deviceId) return
        val job = scope.launch {
            try {
                val request = CapabilityRequest(
                    cmdId = cmd.cmdId,
                    deviceKind = deviceKind,
                    capability = cmd.capability,
                    params = cmd.params,
                    nowMs = nowMs(),
                )
                val result = guardedExecutor.execute(request)
                val response = when (result) {
                    is CapabilityResult.Success -> ResponseEnvelope(
                        cmdId = cmd.cmdId,
                        sessionId = cmd.sessionId,
                        ts = nowMs(),
                        deviceId = deviceId,
                        ok = true,
                        status = result.status,
                        message = result.message,
                        data = result.data,
                    )
                    is CapabilityResult.Failure -> ResponseEnvelope(
                        cmdId = cmd.cmdId,
                        sessionId = cmd.sessionId,
                        ts = nowMs(),
                        deviceId = deviceId,
                        ok = false,
                        status = "error",
                        message = result.message,
                        errorCode = result.code,
                    )
                }
                sendResponse(response)
            } catch (_: CancellationException) {
                sendResponse(
                    ResponseEnvelope(
                        cmdId = cmd.cmdId,
                        sessionId = cmd.sessionId,
                        ts = nowMs(),
                        deviceId = deviceId,
                        ok = false,
                        status = "cancelled",
                        message = "Command cancelled.",
                        errorCode = DeviceErrorCodes.COMMAND_CANCELLED,
                    ),
                )
            } catch (_: Exception) {
                sendResponse(
                    ResponseEnvelope(
                        cmdId = cmd.cmdId,
                        sessionId = cmd.sessionId,
                        ts = nowMs(),
                        deviceId = deviceId,
                        ok = false,
                        status = "error",
                        message = "Internal error executing capability.",
                        errorCode = DeviceErrorCodes.INTERNAL_ERROR,
                    ),
                )
            } finally {
                inFlight.remove(cmd.cmdId)
            }
        }
        inFlight[cmd.cmdId]?.cancel()
        inFlight[cmd.cmdId] = job
    }

    private fun handleCancel(cancel: CancelEnvelope) {
        inFlight.remove(cancel.cmdId)?.cancel()
        onCancelLocate(cancel.cmdId)
    }

    fun cancelAll() {
        for ((_, job) in inFlight) {
            job.cancel()
        }
        inFlight.clear()
    }
}
