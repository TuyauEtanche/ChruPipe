package com.chrupipe.features.video

import com.chrupipe.features.video.repository.QueueRepository
import com.chrupipe.routes.userId
import com.chrupipe.services.ConnectCommand
import com.chrupipe.services.ConnectVideo
import com.chrupipe.services.PlaybackHub
import io.ktor.http.*
import io.ktor.server.application.*
import io.ktor.server.request.*
import io.ktor.server.response.*
import io.ktor.server.routing.*
import kotlinx.serialization.Serializable

@Serializable
data class QueueAddRequest(val video: ConnectVideo, val next: Boolean = false)

@Serializable
data class QueueNextRequest(val deviceId: String? = null)

@Serializable
data class QueueNextResponse(val video: ConnectVideo)

/**
 * Each profile's play queue, shared by all of its devices:
 *   GET    /queue                      the queue, in order
 *   POST   /queue        { video, next }  add at the end, or first with next=true
 *   DELETE /queue/{id}                 remove one
 *   DELETE /queue                      clear
 *   POST   /queue/next   { deviceId? }  take the first video off the queue; with
 *                                       a deviceId, that device starts playing it
 */
fun Route.queueRoutes() {
    route("/queue") {
        get { call.respond(QueueRepository.list(call.userId)) }

        post {
            val request = call.receive<QueueAddRequest>()
            if (request.video.videoId.isBlank()) return@post call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Missing video"))
            if (!QueueRepository.add(call.userId, request.video, request.next)) {
                return@post call.respond(HttpStatusCode.Conflict, mapOf("error" to "The queue is full (${QueueRepository.MAX_ITEMS} videos)"))
            }
            PlaybackHub.queueChanged(call.userId)
            call.respond(HttpStatusCode.Created, QueueRepository.list(call.userId))
        }

        delete("/{id}") {
            val id = call.parameters["id"]?.toIntOrNull()
                ?: return@delete call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Invalid id"))
            QueueRepository.remove(call.userId, id)
            PlaybackHub.queueChanged(call.userId)
            call.respond(HttpStatusCode.NoContent)
        }

        delete {
            QueueRepository.clear(call.userId)
            PlaybackHub.queueChanged(call.userId)
            call.respond(HttpStatusCode.NoContent)
        }

        post("/next") {
            val request = call.receive<QueueNextRequest>()
            val video = QueueRepository.pop(call.userId)
            PlaybackHub.queueChanged(call.userId)
            if (video == null) return@post call.respond(HttpStatusCode.NoContent)
            if (request.deviceId != null) {
                val result = PlaybackHub.command(call.userId, request.deviceId, ConnectCommand(type = "load", video = video, play = true))
                if (result != PlaybackHub.Result.OK) {
                    // That device isn't there: put the video back
                    QueueRepository.add(call.userId, video, next = true)
                    PlaybackHub.queueChanged(call.userId)
                    return@post call.respond(HttpStatusCode.NotFound, mapOf("error" to "That device isn't connected"))
                }
            }
            call.respond(QueueNextResponse(video))
        }
    }
}
