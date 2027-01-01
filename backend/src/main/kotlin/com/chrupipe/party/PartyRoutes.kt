package com.chrupipe.party

import com.chrupipe.connect.deviceIdPattern
import com.chrupipe.routes.user
import com.chrupipe.routes.userId
import io.ktor.http.*
import io.ktor.server.application.*
import io.ktor.server.plugins.BadRequestException
import io.ktor.server.plugins.ContentTransformationException
import io.ktor.server.request.*
import io.ktor.server.response.*
import io.ktor.server.routing.*

/**
 * Watching together (see [PartyHub]).
 *
 *   GET  /party?deviceId=        { serverTime, open, mine }
 *   GET  /party/time             { serverTime }
 *   POST /party                  { deviceId, item, position }
 *   POST /party/{id}/join        { deviceId }
 *   POST /party/{id}/leave       { deviceId }
 *   POST /party/{id}/do          { deviceId, action, position?, speed? }   (play, pause, seek, speed)
 *   POST /party/{id}/report      { deviceId, rev, status, position }
 *   POST /party/{id}/video       { deviceId, item, from }                  (host)
 *   POST /party/{id}/end         { deviceId }                              (host)
 */
fun Route.partyRoutes() {
    route("/party") {
        get {
            val deviceId = call.parameters["deviceId"]?.takeIf { deviceIdPattern.matches(it) }
            call.answer { PartyHub.overview(call.userId, deviceId) }
        }

        get("/time") {
            call.respond(PartyTime(PartyHub.now()))
        }

        post {
            val request = call.body<StartPartyRequest> { it.deviceId } ?: return@post
            call.answer { PartyHub.start(call.userId, call.user.username, request.deviceId, request.item, request.position) }
        }

        post("/{id}/join") {
            val request = call.body<PartyDeviceRequest> { it.deviceId } ?: return@post
            call.answer { PartyHub.join(call.userId, call.user.username, request.deviceId, call.partyId) }
        }

        post("/{id}/leave") {
            val request = call.body<PartyDeviceRequest> { it.deviceId } ?: return@post
            call.answer { PartyHub.leave(call.userId, request.deviceId, call.partyId) }
        }

        post("/{id}/do") {
            val request = call.body<PartyActionRequest> { it.deviceId } ?: return@post
            call.answer {
                PartyHub.act(call.userId, request.deviceId, call.partyId, request.action, request.position, request.speed)
            }
        }

        post("/{id}/report") {
            val request = call.body<PartyReportRequest> { it.deviceId } ?: return@post
            call.answer {
                PartyHub.report(call.userId, request.deviceId, call.partyId, request.rev, request.status, request.position)
            }
        }

        post("/{id}/video") {
            val request = call.body<PartyVideoRequest> { it.deviceId } ?: return@post
            call.answer { PartyHub.video(call.userId, request.deviceId, call.partyId, request.item, request.from) }
        }

        post("/{id}/end") {
            val request = call.body<PartyDeviceRequest> { it.deviceId } ?: return@post
            call.answer { PartyHub.end(call.userId, request.deviceId, call.partyId) }
        }
    }
}

private val ApplicationCall.partyId: String get() = parameters["id"].orEmpty()

/** The request's body with a well-formed device id, or null after answering 400 */
private suspend inline fun <reified T : Any> ApplicationCall.body(deviceId: (T) -> String): T? {
    val request = try {
        receive<T>()
    } catch (_: BadRequestException) {
        null
    } catch (_: ContentTransformationException) {
        null
    }
    if (request == null || !deviceIdPattern.matches(deviceId(request))) {
        respond(HttpStatusCode.BadRequest, mapOf("error" to "Invalid request"))
        return null
    }
    return request
}

/** Runs one call on the hub and answers with its result, or with why it was refused */
private suspend inline fun <reified T : Any> ApplicationCall.answer(call: () -> T) {
    val result = try {
        call()
    } catch (refusal: PartyHub.Refusal) {
        val status = when (refusal) {
            is PartyHub.Refusal.NotFound -> HttpStatusCode.NotFound
            is PartyHub.Refusal.TooMany -> HttpStatusCode.TooManyRequests
            is PartyHub.Refusal.Bad -> HttpStatusCode.BadRequest
        }
        return respond(status, mapOf("error" to refusal.message))
    }
    if (result is Unit) respond(HttpStatusCode.NoContent) else respond(result)
}
