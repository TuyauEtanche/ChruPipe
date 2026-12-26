package com.chrupipe.features.video

import com.chrupipe.features.video.repository.HiddenVideosRepository
import com.chrupipe.routes.userId
import com.chrupipe.connect.LibraryTopic
import com.chrupipe.connect.libraryChanged
import io.ktor.http.*
import io.ktor.server.application.*
import io.ktor.server.request.*
import io.ktor.server.response.*
import io.ktor.server.routing.*

/**
 * Videos hidden from the signed-in profile's suggestions.
 *
 *   GET    /videos/hidden         newest first
 *   GET    /videos/hidden/ids     just the ids, for filtering suggestion screens
 *   POST   /videos/hidden         {videoId, title, uploader, thumbnailUrl}
 *   DELETE /videos/hidden?id=     show it again
 */
fun Route.hiddenVideoRoutes() {
    route("/videos/hidden") {
        get { call.respond(HiddenVideosRepository.list(call.userId)) }
        get("/ids") { call.respond(HiddenVideosRepository.ids(call.userId)) }
        post {
            val request = call.receive<HideVideoRequest>()
            if (request.videoId.isBlank() || request.videoId.length > HiddenVideosRepository.MAX_ID_LENGTH) {
                return@post call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Invalid video id"))
            }
            if (HiddenVideosRepository.hide(call.userId, request)) call.libraryChanged(LibraryTopic.HIDDEN_VIDEOS)
            call.respond(HttpStatusCode.Created, mapOf("hidden" to request.videoId))
        }
        delete {
            val id = call.request.queryParameters["id"]
            if (id.isNullOrBlank()) return@delete call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Missing 'id' parameter"))
            if (HiddenVideosRepository.unhide(call.userId, id)) call.libraryChanged(LibraryTopic.HIDDEN_VIDEOS)
            call.respond(HttpStatusCode.NoContent)
        }
    }
}
