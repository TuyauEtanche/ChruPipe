package com.chrupipe.routes

import com.chrupipe.database.repositories.UserRepository
import com.chrupipe.models.UserModel
import com.chrupipe.services.PairingHub
import io.ktor.http.*
import io.ktor.server.application.*
import io.ktor.server.request.*
import io.ktor.server.response.*
import io.ktor.server.routing.*
import kotlinx.serialization.Serializable

@Serializable
data class PairStartRequest(val deviceName: String = "")

@Serializable
data class PairStartResponse(val pairId: String, val code: String, val expiresIn: Long)

@Serializable
data class PairPollRequest(val pairId: String)

@Serializable
data class PairPollResponse(
    val status: String,
    val token: String? = null,
    val user: UserModel? = null,
    /** The cookie to send the token in: servers can name it themselves (SESSION_COOKIE_NAME), as Dev does */
    val cookieName: String? = null,
)

@Serializable
data class PairApproveRequest(val code: String)

/**
 * Pairing a TV or console by code (see [PairingHub]):
 *   POST /auth/pair/start  { deviceName }  → { pairId, code, expiresIn }   (the device; no session)
 *   POST /auth/pair/poll   { pairId }      → { status: waiting | approved (+ token, user, cookieName) | expired }
 *   POST /pair/approve     { code }        → { deviceName }               (you, signed in)
 */
fun Route.pairingDeviceRoutes() {
    route("/auth/pair") {
        post("/start") {
            val request = call.receive<PairStartRequest>()
            val started = PairingHub.start(request.deviceName)
                ?: return@post call.respond(HttpStatusCode.TooManyRequests, mapOf("error" to "Too many devices waiting to pair. Try again in a few minutes."))
            call.respond(PairStartResponse(started.pairId, started.code, started.expiresInSeconds))
        }
        post("/poll") {
            val request = call.receive<PairPollRequest>()
            when (val result = PairingHub.poll(request.pairId)) {
                PairingHub.PollResult.Waiting -> call.respond(PairPollResponse("waiting"))
                PairingHub.PollResult.Expired -> call.respond(HttpStatusCode.Gone, PairPollResponse("expired"))
                is PairingHub.PollResult.Approved ->
                    call.respond(PairPollResponse("approved", result.token, UserRepository.getById(result.userId), SESSION_COOKIE))
            }
        }
    }
}

fun Route.pairingApproveRoutes() {
    post("/pair/approve") {
        val request = call.receive<PairApproveRequest>()
        when (val result = PairingHub.approve(call.userId, request.code)) {
            is PairingHub.ApproveResult.Approved -> call.respond(mapOf("deviceName" to result.deviceName))
            PairingHub.ApproveResult.WrongCode -> call.respond(HttpStatusCode.NotFound, mapOf("error" to "That code isn't valid. Check the screen and try again."))
            PairingHub.ApproveResult.TooManyTries -> call.respond(HttpStatusCode.TooManyRequests, mapOf("error" to "Too many wrong codes. Try again in a few minutes."))
        }
    }
}
