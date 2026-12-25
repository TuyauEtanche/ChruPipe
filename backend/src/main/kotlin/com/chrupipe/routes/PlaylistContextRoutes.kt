package com.chrupipe.routes

import com.chrupipe.features.music.MusicService
import com.chrupipe.services.PlaylistContextDto
import com.chrupipe.services.PlaylistContextStore
import io.ktor.http.*
import io.ktor.server.application.*
import io.ktor.server.request.*
import io.ktor.server.response.*
import io.ktor.server.routing.*

/**
 * Play all's order for the signed-in profile, so a device that is handed the playlist (started on the phone, playing
 * on the PC) can carry on with it. Not the Connect queue.
 *   PUT /playlist-context/{id}   { id, title, uploader, videos[] }
 *   GET /playlist-context/{id}
 */
fun Route.playlistContextRoutes() {
    route("/playlist-context/{id}") {
        put {
            val id = call.parameters["id"].orEmpty()
            if (!MusicService.isListId(id)) return@put call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Invalid playlist id"))
            val context = call.receive<PlaylistContextDto>()
            val problem = PlaylistContextStore.problem(context) ?: if (context.id != id) "The id does not match" else null
            if (problem != null) return@put call.respond(HttpStatusCode.BadRequest, mapOf("error" to problem))
            PlaylistContextStore.put(call.userId, context)
            call.respond(HttpStatusCode.NoContent)
        }
        get {
            val id = call.parameters["id"].orEmpty()
            if (!MusicService.isListId(id)) return@get call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Invalid playlist id"))
            val context = PlaylistContextStore.get(call.userId, id)
                ?: return@get call.respond(HttpStatusCode.NotFound, mapOf("error" to "No playlist is playing"))
            call.respond(context)
        }
    }
}
