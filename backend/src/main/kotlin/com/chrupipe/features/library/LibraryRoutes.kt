package com.chrupipe.features.library

import com.chrupipe.models.*
import com.chrupipe.connect.LibraryTopic
import com.chrupipe.connect.libraryChanged
import com.chrupipe.connect.positionSaved
import io.ktor.http.*
import io.ktor.server.application.*
import io.ktor.server.request.*
import io.ktor.server.response.*
import io.ktor.server.routing.*
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import com.chrupipe.routes.userId
import com.chrupipe.features.library.repository.HistoryRepository
import com.chrupipe.features.library.repository.PlaylistRepository
import com.chrupipe.features.library.repository.WatchlistRepository
import com.chrupipe.util.Sides

// ─────────────────────────────────────────────
// HISTORY
// ─────────────────────────────────────────────

fun Route.historyRoutes() {
    route("/history") {
        get {
            call.respond(HistoryRepository.getAll(call.userId))
        }
        get("/export") {
            call.respond(ExportEnvelope(schemaVersion = 1, type = "history", data = HistoryRepository.getAll(call.userId)))
        }
        post {
            val request = call.receive<AddToHistoryRequest>()
            if (HistoryRepository.refused(call.userId, request.videoId)) {
                return@post call.respond(HttpStatusCode.Forbidden, mapOf("error" to "History is off for Movies & TV", "code" to "HISTORY_OFF"))
            }
            call.positionSaved(LibraryTopic.HISTORY, HistoryRepository.add(call.userId, request))
            call.respond(HttpStatusCode.Created)
        }
        post("/import") {
            val raw = call.receiveText()
            val items = try {
                val array = parseImportArray(raw, "history")
                Json.decodeFromString<List<HistoryModel>>(array.toString())
            } catch (e: Exception) {
                return@post call.respond(HttpStatusCode.BadRequest, "Invalid import payload: ${e.message}")
            }
            val summary = HistoryRepository.import(call.userId, items)
            if (summary.added + summary.updated > 0) call.libraryChanged(LibraryTopic.HISTORY)
            call.respond(summary)
        }
        delete {
            // ?side=movies clears that side's entries alone
            val only = if (call.request.queryParameters["side"] == Sides.MOVIES) "movies:" else null
            if (HistoryRepository.clearAll(call.userId, only) > 0) call.libraryChanged(LibraryTopic.HISTORY)
            call.respond(HttpStatusCode.NoContent)
        }
        delete("/{id}") {
            val id = call.parameters["id"]?.toIntOrNull()
                ?: return@delete call.respond(HttpStatusCode.BadRequest, "Invalid id")
            if (HistoryRepository.deleteOne(call.userId, id) > 0) call.libraryChanged(LibraryTopic.HISTORY)
            call.respond(HttpStatusCode.NoContent)
        }
    }
}

// ─────────────────────────────────────────────
// WATCHLIST
// ─────────────────────────────────────────────

fun Route.watchlistRoutes() {
    route("/watchlist") {
        get {
            call.respond(WatchlistRepository.getAll(call.userId))
        }
        get("/export") {
            call.respond(ExportEnvelope(schemaVersion = 1, type = "watchlist", data = WatchlistRepository.getAll(call.userId)))
        }
        post {
            val request = call.receive<AddToWatchlistRequest>()
            if (WatchlistRepository.add(call.userId, request)) call.libraryChanged(LibraryTopic.WATCHLIST)
            call.respond(HttpStatusCode.Created)
        }
        post("/import") {
            val raw = call.receiveText()
            val items = try {
                val array = parseImportArray(raw, "watchlist")
                Json.decodeFromString<List<WatchlistModel>>(array.toString())
            } catch (e: Exception) {
                return@post call.respond(HttpStatusCode.BadRequest, "Invalid import payload: ${e.message}")
            }
            val summary = WatchlistRepository.import(call.userId, items)
            if (summary.added > 0) call.libraryChanged(LibraryTopic.WATCHLIST)
            call.respond(summary)
        }
        delete("/{id}") {
            val id = call.parameters["id"]?.toIntOrNull()
                ?: return@delete call.respond(HttpStatusCode.BadRequest, "Invalid id")
            if (WatchlistRepository.remove(call.userId, id) > 0) call.libraryChanged(LibraryTopic.WATCHLIST)
            call.respond(HttpStatusCode.NoContent)
        }
    }
}

// ─────────────────────────────────────────────
// PLAYLISTS
// ─────────────────────────────────────────────

fun Route.playlistRoutes() {
    route("/playlists") {
        get {
            call.respond(PlaylistRepository.getAll(call.userId))
        }
        get("/export") {
            call.respond(ExportEnvelope(schemaVersion = 1, type = "playlists", data = PlaylistRepository.getAllWithVideos(call.userId)))
        }
        post {
            val request = call.receive<CreatePlaylistRequest>()
            val id = PlaylistRepository.create(call.userId, request)
            call.libraryChanged(LibraryTopic.PLAYLISTS)
            call.respond(HttpStatusCode.Created, mapOf("id" to id))
        }
        post("/import") {
            val raw = call.receiveText()
            val items = try {
                val array = parseImportArray(raw, "playlists")
                Json.decodeFromString<List<PlaylistWithVideos>>(array.toString())
            } catch (e: Exception) {
                return@post call.respond(HttpStatusCode.BadRequest, "Invalid import payload: ${e.message}")
            }
            val summary = PlaylistRepository.import(call.userId, items)
            if (summary.added > 0) call.libraryChanged(LibraryTopic.PLAYLISTS)
            call.respond(summary)
        }
        get("/containing") {
            val videoId = call.request.queryParameters["videoId"]
            if (videoId.isNullOrBlank()) return@get call.respond(HttpStatusCode.BadRequest, "Missing videoId")
            call.respond(PlaylistRepository.containing(call.userId, videoId))
        }
        get("/{id}") {
            val id = call.parameters["id"]?.toIntOrNull()
                ?: return@get call.respond(HttpStatusCode.BadRequest, "Invalid id")
            val playlist = PlaylistRepository.getById(call.userId, id)
                ?: return@get call.respond(HttpStatusCode.NotFound, "Playlist not found")
            call.respond(playlist)
        }
        delete("/{id}") {
            val id = call.parameters["id"]?.toIntOrNull()
                ?: return@delete call.respond(HttpStatusCode.BadRequest, "Invalid id")
            if (PlaylistRepository.delete(call.userId, id)) call.libraryChanged(LibraryTopic.PLAYLISTS)
            call.respond(HttpStatusCode.NoContent)
        }
        post("/{id}/videos") {
            val id = call.parameters["id"]?.toIntOrNull()
                ?: return@post call.respond(HttpStatusCode.BadRequest, "Invalid playlist id")
            val request = call.receive<AddToPlaylistRequest>()
            val added = PlaylistRepository.addVideo(call.userId, id, request)
                ?: return@post call.respond(HttpStatusCode.NotFound, "Playlist not found")
            if (added) call.libraryChanged(LibraryTopic.PLAYLISTS)
            call.respond(HttpStatusCode.Created)
        }
        delete("/{id}/videos/{videoItemId}") {
            val id = call.parameters["id"]?.toIntOrNull()
                ?: return@delete call.respond(HttpStatusCode.BadRequest, "Invalid playlist id")
            val videoItemId = call.parameters["videoItemId"]?.toIntOrNull()
                ?: return@delete call.respond(HttpStatusCode.BadRequest, "Invalid video item id")
            if (PlaylistRepository.removeVideo(call.userId, id, videoItemId)) call.libraryChanged(LibraryTopic.PLAYLISTS)
            call.respond(HttpStatusCode.NoContent)
        }
    }
}

private fun parseImportArray(rawBody: String, expectedType: String): JsonArray {
    val element = Json.parseToJsonElement(rawBody)
    if (element is JsonArray) return element

    val root = element as? JsonObject
        ?: throw IllegalArgumentException("Import payload must be a JSON array or object with a 'data' array")

    val actualType = (root["type"] as? JsonPrimitive)?.content
    if (actualType != null && actualType != expectedType) {
        throw IllegalArgumentException("Expected type '$expectedType' but got '$actualType'")
    }

    val dataNode = root["data"]
        ?: throw IllegalArgumentException("Import payload is missing the 'data' array")
    return dataNode.jsonArray
}
