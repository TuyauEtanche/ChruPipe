package com.chrupipe.features.music

import com.chrupipe.services.youtube.rethrowGateRefusal
import com.chrupipe.features.music.repository.MusicLibraryRepository
import com.chrupipe.features.music.repository.MusicLibraryRepository.LimitReached
import io.ktor.http.*
import io.ktor.server.application.*
import io.ktor.server.request.*
import io.ktor.server.response.*
import io.ktor.server.routing.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import com.chrupipe.routes.userId
import com.chrupipe.connect.LibraryTopic
import com.chrupipe.connect.libraryChanged
import com.chrupipe.services.youtube.YouTubeIds

/**
 * The Music tab (YouTube Music):
 *   GET /music/search?q=&type=songs|videos|albums|playlists|artists
 *   GET /music/collection?url=   an album or playlist with its songs
 *   GET /music/radio/{id}        similar songs to keep playing after {id}
 *   GET /music/artist/{channelId} an artist's page
 * and each profile's library (see [musicLibraryRoutes]).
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
                onFailure = { it.rethrowGateRefusal(); call.respond(HttpStatusCode.BadGateway, mapOf("error" to "YouTube Music search failed. Try again.")) },
            )
        }

        get("/collection") {
            val url = call.parameters["url"].orEmpty()
            if (YouTubeIds.playlistIdOf(url) == null) {
                return@get call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Not a YouTube album or playlist link"))
            }
            val result = withContext(Dispatchers.IO) { runCatching { MusicService.collection(url) } }
            result.fold(
                onSuccess = { call.respond(it) },
                onFailure = { it.rethrowGateRefusal(); call.respond(HttpStatusCode.BadGateway, mapOf("error" to "Couldn't load this album or playlist")) },
            )
        }

        get("/radio/{id}") {
            val id = call.parameters["id"].orEmpty()
            if (!YouTubeIds.isVideoId(id)) {
                return@get call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Invalid song id"))
            }
            val result = withContext(Dispatchers.IO) { runCatching { MusicService.radio(id) } }
            result.fold(
                onSuccess = { call.respond(MusicRadioModel(seedId = id, tracks = it)) },
                onFailure = { it.rethrowGateRefusal(); call.respond(HttpStatusCode.BadGateway, mapOf("error" to "Couldn't start a radio for this song")) },
            )
        }

        get("/artist/{channelId}") {
            val id = call.parameters["channelId"].orEmpty()
            if (!MusicService.isChannelId(id)) {
                return@get call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Invalid artist id"))
            }
            val result = withContext(Dispatchers.IO) { runCatching { MusicService.artist(id) } }
            result.fold(
                onSuccess = { call.respond(it) },
                onFailure = { it.rethrowGateRefusal(); call.respond(HttpStatusCode.BadGateway, mapOf("error" to "Couldn't load this artist")) },
            )
        }

        musicLibraryRoutes()
    }
}

/** Runs a library change, turning its refusals into 400 / 409 answers */
private suspend fun ApplicationCall.libraryChange(block: suspend () -> Unit) {
    try {
        block()
    } catch (e: LimitReached) {
        respond(HttpStatusCode.Conflict, mapOf("error" to (e.message ?: "Limit reached")))
    } catch (e: IllegalArgumentException) {
        respond(HttpStatusCode.BadRequest, mapOf("error" to (e.message ?: "Invalid request")))
    }
}

/**
 * Each profile's music library (separate from video playlists and channel
 * subscriptions):
 *   GET    /music/likes                       liked songs, newest first
 *   POST   /music/likes            {track}    like a song
 *   DELETE /music/likes/{videoId}             unlike
 *   GET    /music/playlists                   playlists, most recently changed first
 *   POST   /music/playlists        {name, tracks?}   make one -> {id}
 *   GET    /music/playlists/{id}              one playlist with its songs
 *   PUT    /music/playlists/{id}   {name}     rename
 *   DELETE /music/playlists/{id}
 *   POST   /music/playlists/{id}/tracks  {tracks}   add songs at the end -> {added}
 *   DELETE /music/playlists/{id}/tracks/{itemId}
 *   PUT    /music/playlists/{id}/tracks/{itemId}/position {to}   move a song
 *   GET    /music/artists                     followed artists, by name
 *   POST   /music/artists          {artist}   follow
 *   DELETE /music/artists/{channelId}         unfollow
 *   GET    /music/saved                       saved albums and playlists
 *   POST   /music/saved            {collection}  save
 *   DELETE /music/saved/{listId}              unsave
 */
fun Route.musicLibraryRoutes() {
    val notFound = mapOf("error" to "Playlist not found")

    route("/likes") {
        get { call.respond(MusicLibraryRepository.likes(call.userId)) }
        post {
            val track = call.receive<MusicTrack>()
            call.libraryChange {
                if (!MusicLibraryRepository.like(call.userId, track)) {
                    call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Invalid song"))
                } else {
                    call.libraryChanged(LibraryTopic.MUSIC_LIKES)
                    call.respond(HttpStatusCode.Created, mapOf("liked" to track.id))
                }
            }
        }
        delete("/{videoId}") {
            val removed = MusicLibraryRepository.unlike(call.userId, call.parameters["videoId"].orEmpty())
            if (removed > 0) call.libraryChanged(LibraryTopic.MUSIC_LIKES)
            call.respond(HttpStatusCode.NoContent)
        }
    }

    route("/playlists") {
        get { call.respond(MusicLibraryRepository.playlists(call.userId)) }
        post {
            val request = call.receive<MusicCreatePlaylistRequest>()
            call.libraryChange {
                val id = MusicLibraryRepository.createPlaylist(call.userId, request.name, request.tracks)
                call.libraryChanged(LibraryTopic.MUSIC_PLAYLISTS)
                call.respond(HttpStatusCode.Created, mapOf("id" to id))
            }
        }
        route("/{id}") {
            get {
                val id = call.parameters["id"]?.toIntOrNull()
                val playlist = id?.let { MusicLibraryRepository.playlist(call.userId, it) }
                    ?: return@get call.respond(HttpStatusCode.NotFound, notFound)
                call.respond(playlist)
            }
            put {
                val id = call.parameters["id"]?.toIntOrNull() ?: return@put call.respond(HttpStatusCode.NotFound, notFound)
                val request = call.receive<MusicRenamePlaylistRequest>()
                call.libraryChange {
                    if (MusicLibraryRepository.renamePlaylist(call.userId, id, request.name)) {
                        call.libraryChanged(LibraryTopic.MUSIC_PLAYLISTS)
                        call.respond(HttpStatusCode.NoContent)
                    } else call.respond(HttpStatusCode.NotFound, notFound)
                }
            }
            delete {
                val id = call.parameters["id"]?.toIntOrNull() ?: return@delete call.respond(HttpStatusCode.NotFound, notFound)
                if (MusicLibraryRepository.deletePlaylist(call.userId, id)) {
                    call.libraryChanged(LibraryTopic.MUSIC_PLAYLISTS)
                    call.respond(HttpStatusCode.NoContent)
                } else call.respond(HttpStatusCode.NotFound, notFound)
            }
            post("/tracks") {
                val id = call.parameters["id"]?.toIntOrNull() ?: return@post call.respond(HttpStatusCode.NotFound, notFound)
                val request = call.receive<MusicAddTracksRequest>()
                call.libraryChange {
                    val added = MusicLibraryRepository.addTracks(call.userId, id, request.tracks)
                    if (added == null) call.respond(HttpStatusCode.NotFound, notFound)
                    else {
                        if (added > 0) call.libraryChanged(LibraryTopic.MUSIC_PLAYLISTS)
                        call.respond(mapOf("added" to added))
                    }
                }
            }
            delete("/tracks/{itemId}") {
                val id = call.parameters["id"]?.toIntOrNull()
                val itemId = call.parameters["itemId"]?.toIntOrNull()
                if (id == null || itemId == null || !MusicLibraryRepository.removeTrack(call.userId, id, itemId)) {
                    return@delete call.respond(HttpStatusCode.NotFound, notFound)
                }
                call.libraryChanged(LibraryTopic.MUSIC_PLAYLISTS)
                call.respond(HttpStatusCode.NoContent)
            }
            put("/tracks/{itemId}/position") {
                val id = call.parameters["id"]?.toIntOrNull()
                val itemId = call.parameters["itemId"]?.toIntOrNull()
                val request = call.receive<MusicMoveRequest>()
                if (id == null || itemId == null || !MusicLibraryRepository.moveTrack(call.userId, id, itemId, request.to)) {
                    return@put call.respond(HttpStatusCode.NotFound, notFound)
                }
                call.libraryChanged(LibraryTopic.MUSIC_PLAYLISTS)
                call.respond(HttpStatusCode.NoContent)
            }
        }
    }

    route("/artists") {
        get { call.respond(MusicLibraryRepository.artists(call.userId)) }
        post {
            val artist = call.receive<MusicArtist>()
            call.libraryChange {
                if (!MusicLibraryRepository.follow(call.userId, artist)) {
                    call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Not a YouTube artist link"))
                } else {
                    call.libraryChanged(LibraryTopic.MUSIC_ARTISTS)
                    call.respond(HttpStatusCode.Created, mapOf("followed" to MusicService.artistIdOf(artist.url)))
                }
            }
        }
        delete("/{channelId}") {
            val removed = MusicLibraryRepository.unfollow(call.userId, call.parameters["channelId"].orEmpty())
            if (removed > 0) call.libraryChanged(LibraryTopic.MUSIC_ARTISTS)
            call.respond(HttpStatusCode.NoContent)
        }
    }

    route("/saved") {
        get { call.respond(MusicLibraryRepository.saved(call.userId)) }
        post {
            val collection = call.receive<MusicCollection>()
            call.libraryChange {
                if (!MusicLibraryRepository.save(call.userId, collection)) {
                    call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Not a YouTube album or playlist link"))
                } else {
                    call.libraryChanged(LibraryTopic.MUSIC_SAVED)
                    call.respond(HttpStatusCode.Created, mapOf("saved" to YouTubeIds.playlistIdOf(collection.url)))
                }
            }
        }
        delete("/{listId}") {
            val removed = MusicLibraryRepository.unsave(call.userId, call.parameters["listId"].orEmpty())
            if (removed > 0) call.libraryChanged(LibraryTopic.MUSIC_SAVED)
            call.respond(HttpStatusCode.NoContent)
        }
    }
}
