package com.chrupipe.routes

import com.chrupipe.models.MusicRadioModel
import com.chrupipe.services.MusicService
import io.ktor.http.*
import io.ktor.server.application.*
import io.ktor.server.response.*
import io.ktor.server.routing.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * The Music tab (YouTube Music):
 *   GET /music/search?q=&type=songs|videos|albums|playlists|artists
 *   GET /music/collection?url=   an album or playlist with its songs
 *   GET /music/radio/{id}        similar songs to keep playing after {id}
 * Songs play through the normal GET /stream/{id}, audio only.
 */
fun Route.musicRoutes() {
    route("/music") {
        get("/search") {
            val query = call.parameters["q"]?.trim().orEmpty()
            val type = call.parameters["type"] ?: "songs"
            if (query.isEmpty() || query.length > 200) {
                return@get call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Type something to search for"))
            }
            if (type !in MusicService.SEARCH_TYPES) {
                return@get call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Unknown search type"))
            }
            val result = withContext(Dispatchers.IO) {
                runCatching { MusicService.search(query, type) }
            }
            result.fold(
                onSuccess = { call.respond(it) },
                onFailure = { call.respond(HttpStatusCode.BadGateway, mapOf("error" to "YouTube Music search failed. Try again.")) },
            )
        }

        get("/collection") {
            val url = call.parameters["url"].orEmpty()
            if (MusicService.playlistIdOf(url) == null) {
                return@get call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Not a YouTube album or playlist link"))
            }
            val result = withContext(Dispatchers.IO) { runCatching { MusicService.collection(url) } }
            result.fold(
                onSuccess = { call.respond(it) },
                onFailure = { call.respond(HttpStatusCode.BadGateway, mapOf("error" to "Couldn't load this album or playlist")) },
            )
        }

        get("/radio/{id}") {
            val id = call.parameters["id"].orEmpty()
            if (!MusicService.isVideoId(id)) {
                return@get call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Invalid song id"))
            }
            val result = withContext(Dispatchers.IO) { runCatching { MusicService.radio(id) } }
            result.fold(
                onSuccess = { call.respond(MusicRadioModel(seedId = id, tracks = it)) },
                onFailure = { call.respond(HttpStatusCode.BadGateway, mapOf("error" to "Couldn't start a radio for this song")) },
            )
        }
    }
}
