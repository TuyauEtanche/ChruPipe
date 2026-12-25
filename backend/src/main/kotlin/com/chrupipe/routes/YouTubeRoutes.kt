/**
 * YouTubeRoutes.kt (now: ExtractionRoutes.kt in behaviour)
 *
 * API routes that call NewPipeExtractor via the services below.
 * All routes now support a `service` query param to target different platforms.
 *
 * Examples:
 *   GET /search?q=lofi                         → searches YouTube (default)
 *   GET /search?q=lofi&service=soundcloud      → searches SoundCloud
 *   GET /stream?url=https://soundcloud.com/... → streams any URL
 *   GET /trending?service=soundcloud           → SoundCloud charts
 *   GET /services                              → list all supported services
 */

package com.chrupipe.routes

import com.chrupipe.services.youtube.rethrowGateRefusal
import com.chrupipe.database.repositories.PopularHiddenRepository
import com.chrupipe.models.HideChannelRequest
import com.chrupipe.models.ServiceInfoModel
import com.chrupipe.services.ChannelBrowse
import com.chrupipe.services.youtube.VideoLookup
import com.chrupipe.services.youtube.ChannelLookup
import com.chrupipe.services.youtube.SupportedServices
import com.chrupipe.services.VideoSearch
import com.chrupipe.services.PopularVideos
import com.chrupipe.services.VideoComments
import com.chrupipe.services.youtube.YouTubeIds
import com.chrupipe.services.PageTokenGoneException
import com.chrupipe.services.StreamExtractionErrorClassifier
import com.chrupipe.services.VideoUnavailableException
import io.ktor.http.*
import io.ktor.server.application.*
import io.ktor.server.request.*
import io.ktor.server.response.*
import io.ktor.server.routing.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** List all supported streaming services — used by the frontend service selector */
fun Route.servicesRoutes() {
    get("/services") {
        val services = SupportedServices.SUPPORTED_SERVICES.map { (id, info) ->
            ServiceInfoModel(
                id                = id,
                name              = info.name,
                baseUrl           = info.baseUrl,
                supportsTrending  = info.supportsTrending,
                supportsComments  = info.supportsComments
            )
        }
        call.respond(services)
    }
}

/**
 * Search — supports all services via ?service= param.
 * GET /search?q=lofi
 * GET /search?q=lofi&service=soundcloud
 */
fun Route.searchRoutes() {
    get("/search") {
        val query = call.parameters["q"]
            ?: return@get call.respond(HttpStatusCode.BadRequest, "Missing query parameter 'q'")
        val service = call.parameters["service"] ?: "youtube"
        val results = VideoSearch.search(query, service)
        call.respond(results)
    }

    // Autocomplete for the search box: GET /search/suggestions?q=lo&service=youtube
    // Returns a JSON array of strings; a failing source answers 502 (the app then just shows no suggestions).
    get("/search/suggestions") {
        val query = call.parameters["q"] ?: ""
        val service = call.parameters["service"] ?: "youtube"
        runCatching { VideoSearch.suggestions(query, service) }.fold(
            onSuccess = { call.respond(it) },
            onFailure = { it.rethrowGateRefusal(); call.respond(HttpStatusCode.BadGateway, mapOf("error" to "Suggestions are unavailable right now.")) },
        )
    }
}

/**
 * Stream — accepts a full content URL; service is auto-detected.
 * GET /stream?url=https://www.youtube.com/watch?v=ID
 * GET /stream?url=https://soundcloud.com/artist/track
 */
fun Route.streamRoutes() {
    get("/stream") {
        val url = call.parameters["url"]
            ?: return@get call.respond(HttpStatusCode.BadRequest, "Missing 'url' parameter")
        try {
            val stream = VideoLookup.getStreams(url)
            call.respond(stream)
        } catch (e: VideoUnavailableException) {
            println("[INFO] Stream not available: ${safeForLog(url)}: ${e.message}")
            throw e
        } catch (e: Exception) {
            e.rethrowGateRefusal()
            val errorMsg = StreamExtractionErrorClassifier.describe(url, e)
            println("[ERROR] Stream extraction failed: $errorMsg")
            e.printStackTrace()
            throw IllegalArgumentException(errorMsg)
        }
    }

    // Keep legacy route for YouTube backward compatibility
    // GET /stream/{id} still works as YouTube shorthand
    get("/stream/{id}") {
        val id = call.parameters["id"]
            ?: return@get call.respond(HttpStatusCode.BadRequest, "Missing video id")
        val url = "https://www.youtube.com/watch?v=$id"
        try {
            val stream = VideoLookup.getStreams(url, forMusic = call.parameters["for"] == "music")
            call.respond(stream)
        } catch (e: VideoUnavailableException) {
            println("[INFO] Stream not available: ${safeForLog(url)}: ${e.message}")
            throw e
        } catch (e: Exception) {
            e.rethrowGateRefusal()
            val errorMsg = StreamExtractionErrorClassifier.describe(url, e)
            println("[ERROR] YouTube stream extraction failed: $errorMsg")
            e.printStackTrace()
            throw IllegalArgumentException(errorMsg)
        }
    }
}

/**
 * Channel — accepts a full channel URL; service is auto-detected.
 * GET /channel?url=https://www.youtube.com/channel/UC...
 * GET /channel?url=https://soundcloud.com/artist
 */
fun Route.channelRoutes() {
    get("/channel") {
        val url = call.parameters["url"]
            ?: return@get call.respond(HttpStatusCode.BadRequest, "Missing 'url' parameter")
        val channel = ChannelLookup.getChannel(url, call.userId)
        call.respond(channel)
    }

    // Keep legacy YouTube shorthand: GET /channel/{id}
    get("/channel/{id}") {
        val id = call.parameters["id"]
            ?: return@get call.respond(HttpStatusCode.BadRequest, "Missing channel id")
        val url = "https://www.youtube.com/channel/$id"
        val channel = ChannelLookup.getChannel(url, call.userId)
        call.respond(channel)
    }

    // A page of a channel's Videos, Shorts or Live tab (`tab=videos|shorts|livestreams`, default videos); `page` is the nextPage token of the previous page
    get("/channel/videos") {
        val url = call.parameters["url"]
            ?: return@get call.respond(HttpStatusCode.BadRequest, "Missing 'url' parameter")
        val page = call.parameters["page"]?.takeIf { it.isNotEmpty() }
        val tab = call.parameters["tab"]?.takeIf { it.isNotEmpty() } ?: "videos"
        val result = withContext(Dispatchers.IO) { runCatching { ChannelBrowse.channelVideos(url, page, call.userId, tab) } }
        result.fold(onSuccess = { call.respond(it) }, onFailure = { call.respondChannelFailure(it) })
    }

    // The channel's own playlists (YouTube's Playlists tab); a channel without one answers an empty list
    get("/channel/playlists") {
        val url = call.parameters["url"]
            ?: return@get call.respond(HttpStatusCode.BadRequest, "Missing 'url' parameter")
        val page = call.parameters["page"]?.takeIf { it.isNotEmpty() }
        val result = withContext(Dispatchers.IO) { runCatching { ChannelBrowse.channelPlaylists(url, page, call.userId) } }
        result.fold(onSuccess = { call.respond(it) }, onFailure = { call.respondChannelFailure(it) })
    }
}

/** A YouTube playlist: GET /youtube/playlist?id=PL...&page= (the id is checked, the URL is built here) */
fun Route.youtubePlaylistRoutes() {
    get("/youtube/playlist") {
        val id = call.parameters["id"]
            ?: return@get call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Missing 'id' parameter"))
        if (!YouTubeIds.isListId(id)) {
            return@get call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Invalid playlist id"))
        }
        val page = call.parameters["page"]?.takeIf { it.isNotEmpty() }
        val result = withContext(Dispatchers.IO) { runCatching { ChannelBrowse.playlist(id, page, call.userId) } }
        result.fold(onSuccess = { call.respond(it) }, onFailure = { call.respondChannelFailure(it) })
    }
}

/** 410 for an expired page token (the client restarts from page 1), 400 for bad input, 502 for a YouTube failure */
private suspend fun ApplicationCall.respondChannelFailure(e: Throwable) {
    e.rethrowGateRefusal()
    when (e) {
        is PageTokenGoneException -> respond(HttpStatusCode.Gone, mapOf("error" to (e.message ?: "Page expired")))
        is IllegalArgumentException -> respond(HttpStatusCode.BadRequest, mapOf("error" to (e.message ?: "Invalid request")))
        else -> respond(HttpStatusCode.BadGateway, mapOf("error" to "YouTube could not be reached. Try again."))
    }
}

/**
 * Trending — per service, for the Popular tab.
 * GET /trending                       → YouTube trending
 * GET /trending?service=soundcloud    → SoundCloud charts
 * GET /trending?seed=123              → the same seed gives the same page; a
 *                                       new seed shows other popular videos
 * Channels the profile hid from Popular are left out.
 *
 *   GET    /popular/feed?service=&seed=&after=   the same list a page at a time
 *                                            ({videos, nextCursor}), for endless scrolling
 *
 *   GET    /popular/hidden                   channels hidden from Popular
 *   POST   /popular/hidden  {channelUrl, channelName}   "Don't show this"
 *   DELETE /popular/hidden?url=              show that channel again
 */
fun Route.trendingRoutes() {
    get("/trending") {
        val service = call.parameters["service"] ?: "youtube"
        val seed = call.parameters["seed"]?.toLongOrNull() ?: kotlin.random.Random.nextLong()
        val hidden = PopularHiddenRepository.keys(call.userId)
        val trending = withContext(Dispatchers.IO) { PopularVideos.getPopular(service, seed, hidden) }
        call.respond(trending)
    }

    get("/popular/feed") {
        val service = call.parameters["service"] ?: "youtube"
        val seed = call.parameters["seed"]?.toLongOrNull()
            ?: return@get call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Missing seed"))
        val after = call.parameters["after"]
        val hidden = PopularHiddenRepository.keys(call.userId)
        val page = withContext(Dispatchers.IO) { PopularVideos.getPopularPage(service, seed, after, hidden) }
            ?: return@get call.respond(HttpStatusCode.BadGateway, mapOf("error" to "Could not load more popular videos"))
        call.respond(page)
    }

    route("/popular/hidden") {
        get { call.respond(PopularHiddenRepository.list(call.userId)) }
        post {
            val request = call.receive<HideChannelRequest>()
            try {
                if (!PopularHiddenRepository.hide(call.userId, request.channelUrl, request.channelName)) {
                    call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Invalid channel link"))
                } else {
                    call.respond(HttpStatusCode.Created, mapOf("hidden" to request.channelUrl))
                }
            } catch (e: PopularHiddenRepository.LimitReached) {
                call.respond(HttpStatusCode.Conflict, mapOf("error" to (e.message ?: "Limit reached")))
            }
        }
        delete {
            val url = call.parameters["url"]
                ?: return@delete call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Missing 'url' parameter"))
            PopularHiddenRepository.unhide(call.userId, url)
            call.respond(HttpStatusCode.NoContent)
        }
    }
}

/**
 * Comments — YouTube only; other services return empty list.
 * GET /comments?url=https://www.youtube.com/watch?v=ID
 */
fun Route.commentRoutes() {
    get("/comments") {
        val url = call.parameters["url"]
            ?: return@get call.respond(HttpStatusCode.BadRequest, "Missing 'url' parameter")
        val comments = VideoComments.getComments(url)
        call.respond(comments)
    }

    // Legacy: GET /comments/{videoId} (YouTube only)
    get("/comments/{videoId}") {
        val videoId = call.parameters["videoId"]
            ?: return@get call.respond(HttpStatusCode.BadRequest, "Missing video id")
        val url = "https://www.youtube.com/watch?v=$videoId"
        val comments = VideoComments.getComments(url)
        call.respond(comments)
    }
}
