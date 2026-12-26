package com.chrupipe.features.podcast


import com.chrupipe.features.podcast.repository.PodcastUserStateRepository as State
import com.chrupipe.models.*
import io.ktor.http.*
import io.ktor.server.application.*
import io.ktor.server.request.*
import io.ktor.server.response.*
import io.ktor.server.routing.*
import io.ktor.util.pipeline.PipelineContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import com.chrupipe.routes.userId
import com.chrupipe.connect.LibraryTopic
import com.chrupipe.connect.libraryChanged
import com.chrupipe.connect.positionSaved

/**
 * Podcast user state (M5.1c), all per profile. Gates and reset behaviour: docs/PODCAST_USER_STATE.md.
 *
 *   GET    /podcasts/progress?limit=&cursor=   the profile's progress and the progress epoch
 *   PUT    /podcasts/progress                  {epoch, items:[{videoId, position, duration, done, at, resetToken}]}
 *   POST   /podcasts/progress/reset            {epoch, videoIds:[...]}  forget episodes, protect each with a fresh token
 *   POST   /podcasts/progress/clear            forget all progress, new epoch, tombstones gone
 *   GET    /podcasts/saved?limit=&cursor=      saved episodes, newest first
 *   GET/PUT/DELETE /podcasts/saved/{videoId}
 *   GET    /podcasts/history?limit=&cursor=    listening history, newest first, and the history epoch
 *   PUT    /podcasts/history                   {epoch, items:[{videoId, at}]}
 *   POST   /podcasts/history/clear             forget the history, new history epoch (progress untouched)
 */
fun Route.podcastStateRoutes() {
    route("/progress") {
        get {
            val limit = call.pageLimit() ?: return@get
            val cursor = call.parameters["cursor"]?.takeIf { it.isNotEmpty() }
            if (cursor != null && !VIDEO_ID.matches(cursor)) return@get call.respond(HttpStatusCode.BadRequest, PodcastApiError("Invalid cursor", "invalid_cursor"))
            call.respond(withContext(Dispatchers.IO) { State.getProgress(call.userId, limit, cursor) })
        }

        put {
            val request = call.readBody<PodcastProgressPutRequest>() ?: return@put
            if (!call.validEpoch(request.epoch) || !call.validBatch(request.items.size)) return@put
            val bad = request.items.firstOrNull { !validProgress(it) }
            if (bad != null) return@put call.respond(HttpStatusCode.BadRequest, PodcastApiError("Invalid progress for ${bad.videoId.take(32)}", "invalid_item"))
            when (val r = withContext(Dispatchers.IO) { State.putProgress(call.userId, request.epoch, request.items) }) {
                is State.SyncOutcome.Ok -> {
                    call.positionSaved(LibraryTopic.PODCAST_PROGRESS, r.notice)
                    call.respond(PodcastSyncResponse(r.epoch, r.results))
                }
                is State.SyncOutcome.StaleEpoch -> call.respondStaleEpoch(r.epoch)
            }
        }

        post("/reset") {
            val request = call.readBody<PodcastResetRequest>() ?: return@post
            if (!call.validEpoch(request.epoch) || !call.validBatch(request.videoIds.size)) return@post
            if (request.videoIds.any { !VIDEO_ID.matches(it) }) return@post call.respond(HttpStatusCode.BadRequest, PodcastApiError("Invalid video id", "invalid_item"))
            when (val r = withContext(Dispatchers.IO) { State.resetEpisodes(call.userId, request.epoch, request.videoIds) }) {
                is State.ResetOutcome.Ok -> {
                    if (r.results.any { it.status == "reset" }) call.libraryChanged(LibraryTopic.PODCAST_PROGRESS)
                    call.respond(PodcastSyncResponse(r.epoch, r.results))
                }
                is State.ResetOutcome.StaleEpoch -> call.respondStaleEpoch(r.epoch)
                is State.ResetOutcome.TombstoneLimit -> call.respond(
                    HttpStatusCode.Conflict,
                    PodcastApiError("Too many episodes have been reset (at most ${r.limit}). Nothing was changed; clear all progress to start over.", "tombstone_limit", limit = r.limit),
                )
            }
        }

        post("/clear") {
            val expected = call.readOptionalEpoch() ?: return@post
            when (val r = withContext(Dispatchers.IO) { State.clearProgress(call.userId, expected.value) }) {
                is State.ClearOutcome.Ok -> {
                    call.libraryChanged(LibraryTopic.PODCAST_PROGRESS)
                    call.respond(PodcastEpochResponse(r.epoch))
                }
                is State.ClearOutcome.StaleEpoch -> call.respondStaleEpoch(r.epoch)
            }
        }
    }

    route("/saved") {
        get {
            val limit = call.pageLimit() ?: return@get
            val page = withContext(Dispatchers.IO) { State.listSaved(call.userId, limit, call.parameters["cursor"]?.takeIf { it.isNotEmpty() }) }
                ?: return@get call.respond(HttpStatusCode.BadRequest, PodcastApiError("Invalid cursor", "invalid_cursor"))
            call.respond(page)
        }
        get("/{videoId}") {
            val id = call.videoIdParam() ?: return@get
            val entry = withContext(Dispatchers.IO) { State.getSaved(call.userId, id) }
                ?: return@get call.respond(HttpStatusCode.NotFound, PodcastApiError("Not saved", "not_saved"))
            call.respond(entry)
        }
        put("/{videoId}") {
            val id = call.videoIdParam() ?: return@put
            when (val r = withContext(Dispatchers.IO) { State.save(call.userId, id) }) {
                is State.SaveOutcome.Saved -> call.respond(if (r.created) HttpStatusCode.Created else HttpStatusCode.OK, r.entry)
                State.SaveOutcome.UnknownEpisode -> call.respond(HttpStatusCode.NotFound, PodcastApiError("Unknown episode", "unknown_episode"))
                State.SaveOutcome.LimitReached -> call.respond(
                    HttpStatusCode.Conflict,
                    PodcastApiError("You can save at most ${State.MAX_SAVED} episodes", "saved_limit", limit = State.MAX_SAVED),
                )
            }
        }
        delete("/{videoId}") {
            val id = call.videoIdParam() ?: return@delete
            withContext(Dispatchers.IO) { State.unsave(call.userId, id) }
            call.respond(HttpStatusCode.NoContent)
        }
    }

    route("/history") {
        get {
            val limit = call.pageLimit() ?: return@get
            val page = withContext(Dispatchers.IO) { State.getHistory(call.userId, limit, call.parameters["cursor"]?.takeIf { it.isNotEmpty() }) }
                ?: return@get call.respond(HttpStatusCode.BadRequest, PodcastApiError("Invalid cursor", "invalid_cursor"))
            call.respond(page)
        }
        put {
            val request = call.readBody<PodcastHistoryPutRequest>() ?: return@put
            if (!call.validEpoch(request.epoch) || !call.validBatch(request.items.size)) return@put
            if (request.items.any { !VIDEO_ID.matches(it.videoId) || it.at <= 0 || it.at > MAX_AT }) {
                return@put call.respond(HttpStatusCode.BadRequest, PodcastApiError("Invalid history item", "invalid_item"))
            }
            when (val r = withContext(Dispatchers.IO) { State.putHistory(call.userId, request.epoch, request.items) }) {
                is State.SyncOutcome.Ok -> call.respond(PodcastSyncResponse(r.epoch, r.results))
                is State.SyncOutcome.StaleEpoch -> call.respondStaleEpoch(r.epoch)
            }
        }
        post("/clear") {
            val expected = call.readOptionalEpoch() ?: return@post
            when (val r = withContext(Dispatchers.IO) { State.clearHistory(call.userId, expected.value) }) {
                is State.ClearOutcome.Ok -> call.respond(PodcastEpochResponse(r.epoch))
                is State.ClearOutcome.StaleEpoch -> call.respondStaleEpoch(r.epoch)
            }
        }
    }
}

private val VIDEO_ID = Regex("^[A-Za-z0-9_-]{1,32}$")
private const val MAX_AT = 4_000_000_000_000L          // year 2096 in ms
private const val MAX_SECONDS = 10_000_000.0
private const val MAX_BODY = 512 * 1024
private val stateJson = Json { ignoreUnknownKeys = true }

internal fun validProgress(e: PodcastProgressItem) =
    VIDEO_ID.matches(e.videoId) && e.position.isFinite() && e.position in 0.0..MAX_SECONDS &&
        e.duration.isFinite() && e.duration in 0.0..MAX_SECONDS && e.at in 1..MAX_AT &&
        (e.resetToken == null || e.resetToken.length in 1..64)

private suspend inline fun <reified T> ApplicationCall.readBody(): T? {
    val text = runCatching { receiveText() }.getOrNull()
    if (text == null || text.length > MAX_BODY) {
        respond(HttpStatusCode.PayloadTooLarge, PodcastApiError("Request too large", "body_too_large"))
        return null
    }
    return runCatching { stateJson.decodeFromString<T>(text) }.getOrNull()
        ?: run { respond(HttpStatusCode.BadRequest, PodcastApiError("Invalid request", "invalid_request")); null }
}

private class Expected(val value: String?)

/** A clear may name the epoch it was issued under (`{"epoch": "..."}`); an empty body means "whatever is current" */
private suspend fun ApplicationCall.readOptionalEpoch(): Expected? {
    val text = runCatching { receiveText() }.getOrNull()
    if (text == null || text.length > 1024) { respond(HttpStatusCode.PayloadTooLarge, PodcastApiError("Request too large", "body_too_large")); return null }
    if (text.isBlank()) return Expected(null)
    val epoch = runCatching { stateJson.decodeFromString<PodcastEpochOptional>(text).epoch }.getOrElse {
        respond(HttpStatusCode.BadRequest, PodcastApiError("Invalid request", "invalid_request")); return null
    }
    if (epoch != null && (epoch.isEmpty() || epoch.length > 64)) { respond(HttpStatusCode.BadRequest, PodcastApiError("Invalid epoch", "invalid_epoch")); return null }
    return Expected(epoch)
}

@kotlinx.serialization.Serializable
private data class PodcastEpochOptional(val epoch: String? = null)

private suspend fun ApplicationCall.validEpoch(epoch: String): Boolean {
    if (epoch.isEmpty() || epoch.length > 64) { respond(HttpStatusCode.BadRequest, PodcastApiError("Missing or invalid epoch", "invalid_epoch")); return false }
    return true
}

private suspend fun ApplicationCall.validBatch(size: Int): Boolean {
    if (size > State.MAX_BATCH) {
        respond(HttpStatusCode.BadRequest, PodcastApiError("At most ${State.MAX_BATCH} items per request", "batch_too_large", limit = State.MAX_BATCH))
        return false
    }
    return true
}

private suspend fun ApplicationCall.respondStaleEpoch(epoch: String) = respond(
    HttpStatusCode.Conflict,
    PodcastApiError("This was reset since you last synced. Your change was dropped; fetch the current state.", "stale_epoch", epoch = epoch),
)

private suspend fun ApplicationCall.pageLimit(): Int? {
    val raw = parameters["limit"] ?: return 100
    val n = raw.toIntOrNull()
    if (n == null || n !in 1..500) { respond(HttpStatusCode.BadRequest, PodcastApiError("limit must be 1 to 500", "invalid_limit")); return null }
    return n
}

private suspend fun ApplicationCall.videoIdParam(): String? {
    val id = parameters["videoId"].orEmpty()
    if (!VIDEO_ID.matches(id)) { respond(HttpStatusCode.BadRequest, PodcastApiError("Invalid video id", "invalid_id")); return null }
    return id
}
