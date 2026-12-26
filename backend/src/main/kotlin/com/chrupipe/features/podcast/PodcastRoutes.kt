package com.chrupipe.features.podcast

import com.chrupipe.features.podcast.repository.PodcastFeedShowRepository
import com.chrupipe.features.podcast.repository.PodcastCatalogRepository
import com.chrupipe.features.podcast.repository.PodcastEpisodeRepository
import com.chrupipe.features.podcast.repository.PodcastSubscriptionRepository
import com.chrupipe.models.*
import com.chrupipe.features.podcast.source.*
import com.chrupipe.services.youtube.*
import com.chrupipe.features.podcast.directory.PodcastDirectory
import io.ktor.http.*
import io.ktor.server.application.*
import io.ktor.server.request.*
import io.ktor.server.response.*
import io.ktor.server.routing.*
import io.ktor.util.pipeline.PipelineContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.withContext
import java.time.LocalDateTime
import com.chrupipe.routes.userId
import com.chrupipe.connect.LibraryTopic
import com.chrupipe.connect.libraryChanged

private val CURSOR_CHARS = Regex("^[A-Za-z0-9_=%.~+/-]+$")
private const val MAX_CURSOR = 8192

/**
 * Podcasts (YouTube):
 *   GET /podcasts/directory/search?q=&limit=  shows of the public podcast list the server keeps a copy of
 *   GET /podcasts/search?q=&cursor=   podcasts YouTube explicitly flags as such; each is saved to the shared catalog
 *   GET /podcasts/resolve?url=        what a playlist/channel link points at; saves and subscribes nothing
 *   GET /podcasts/shows/{id}          a catalog show (flagged ones are public; others only for people who follow them)
 *
 * Following (per profile) and episodes:
 *   GET    /podcasts/subscriptions                       the shows this profile follows
 *   POST   /podcasts/subscriptions                       follow: {showId} (a flagged catalog show) or {url, override?} (a playlist link)
 *   GET    /podcasts/subscriptions/{showId}              one follow, with its refresh state
 *   DELETE /podcasts/subscriptions/{showId}              unfollow (the shared show and its episodes stay)
 *   POST   /podcasts/subscriptions/{showId}/refresh      ask for a refresh now
 *   GET    /podcasts/shows/{id}/episodes?limit=&cursor=&include=all&order=newest|oldest   episodes of a show this profile follows (newest first by default)
 *   GET    /podcasts/new-episodes                        what the followed shows published lately
 *   GET    /podcasts/episodes?ids=a,b,c                  up to 20 episodes of followed shows
 */
fun Route.podcastRoutes() {
    route("/podcasts") {
        get("/directory/search") {
            val query = call.parameters["q"]?.trim().orEmpty()
            val limit = call.parameters["limit"]?.let { it.toIntOrNull() ?: 0 } ?: 20
            if (query.isEmpty()) return@get call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Type something to search for"))
            if (query.length > 200) return@get call.respond(HttpStatusCode.BadRequest, mapOf("error" to "That search is too long"))
            if (limit !in 1..50) return@get call.respond(HttpStatusCode.BadRequest, mapOf("error" to "limit must be 1 to 50"))
            // A list that can't be read is the same as none: search falls back to YouTube
            val found = try {
                PodcastDirectory.search(query, limit)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                call.application.environment.log.warn("podcast list unreadable: {}", e.javaClass.simpleName)
                null
            }
            val userId = call.userId
            val results = withContext(Dispatchers.IO) { withLinkedPlaylists(userId, found.orEmpty()) }
            call.respond(PodcastDirectorySearchResponse(found != null, results))
        }

        get("/search") {
            val query = call.parameters["q"]?.trim().orEmpty()
            val cursor = call.parameters["cursor"]?.takeIf { it.isNotEmpty() }
            if (cursor == null && query.isEmpty()) {
                return@get call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Type something to search for"))
            }
            if (query.length > 200) {
                return@get call.respond(HttpStatusCode.BadRequest, mapOf("error" to "That search is too long"))
            }
            if (cursor != null && (cursor.length > MAX_CURSOR || !CURSOR_CHARS.matches(cursor))) {
                return@get call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Invalid cursor"))
            }
            val page = when (val r = viaYouTubeGate { PodcastSources.current().search(query, cursor) }) {
                is GatedLookup.Done -> r.value
                is GatedLookup.Unavailable -> return@get call.respondUnavailable(r)
                GatedLookup.Failed -> return@get call.respond(HttpStatusCode.BadGateway, mapOf("error" to "Podcast search failed. Try again."))
            }
            // Only what the server itself parsed as flagged goes into the catalog
            val shows = withContext(Dispatchers.IO) {
                page.podcasts.distinctBy { it.id }.map { PodcastCatalogRepository.upsertFlagged(it) }
            }
            call.respond(PodcastSearchResponse(query = query, results = shows, nextCursor = page.nextCursor))
        }

        get("/resolve") {
            val target = PodcastUrl.parse(call.parameters["url"].orEmpty())
                ?: return@get call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Not a supported YouTube playlist or channel link"))
            val show = when (val r = viaYouTubeGate { PodcastSources.current().resolve(target) }) {
                is GatedLookup.Done -> r.value
                is GatedLookup.Unavailable -> return@get call.respondUnavailable(r)
                GatedLookup.Failed -> return@get call.respond(HttpStatusCode.BadGateway, mapOf("error" to "Couldn't look up that link. Try again."))
            } ?: return@get call.respond(HttpStatusCode.NotFound, mapOf("error" to "Couldn't find a show at that link"))
            // Only a show this profile may see is revealed as known
            val known = withContext(Dispatchers.IO) { PodcastCatalogRepository.findBySourceVisible(show.ref, call.userId) }
            call.respond(
                PodcastResolveResponse(
                    sourceType = show.ref.sourceType,
                    sourceId = show.ref.sourceId,
                    title = show.title,
                    publisher = show.publisher,
                    publisherId = show.publisherId,
                    description = show.description,
                    thumbnailUrl = show.thumbnailUrl,
                    episodeCount = show.episodeCount,
                    isPodcastShowPage = show.isPodcastShowPage,
                    catalogId = known?.id,
                )
            )
        }

        get("/shows/{id}") {
            val id = call.parameters["id"]?.toIntOrNull()
                ?: return@get call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Invalid show id"))
            val show = withContext(Dispatchers.IO) { PodcastCatalogRepository.findVisible(id, call.userId) }
                ?: return@get call.respond(HttpStatusCode.NotFound, mapOf("error" to "Show not found"))
            call.respond(show)
        }

        get("/shows/{id}/episodes") { episodeList() }

        get("/new-episodes") {
            val userId = call.userId
            val episodes = withContext(Dispatchers.IO) { PodcastEpisodeRepository.newFor(userId, LocalDateTime.now()) }
            call.respond(PodcastFollowedEpisodes(episodes))
        }

        get("/episodes") {
            val ids = call.parameters["ids"].orEmpty().split(',').filter { it.isNotBlank() }.distinct()
            if (ids.isEmpty() || ids.size > MAX_EPISODE_IDS || ids.any { it.length > MAX_EPISODE_ID }) {
                return@get call.respond(HttpStatusCode.BadRequest, PodcastApiError("Send 1 to $MAX_EPISODE_IDS episode ids", "invalid_ids"))
            }
            val userId = call.userId
            val episodes = withContext(Dispatchers.IO) { PodcastEpisodeRepository.followedByIds(userId, ids) }
            call.respond(PodcastFollowedEpisodes(episodes))
        }

        // One episode, for the text under the player: a queued track carries no description
        get("/episodes/{id}") {
            val id = call.parameters["id"].orEmpty()
            val userId = call.userId
            val episode = if (id.length > MAX_EPISODE_ID) null
                else withContext(Dispatchers.IO) { PodcastEpisodeRepository.followed(userId, id) }
            if (episode == null) return@get call.respond(HttpStatusCode.NotFound, PodcastApiError("Episode not found", "not_found"))
            call.respond(episode)
        }

        podcastStateRoutes()
        podcastAudioRoutes()

        route("/subscriptions") {
            get {
                val userId = call.userId
                val refresher = PodcastRefresh.current()
                val list = withContext(Dispatchers.IO) {
                    PodcastSubscriptionRepository.list(userId).map { (sub, show) -> subscriptionModel(sub, show, refresher) }
                }
                call.respond(PodcastSubscriptionList(list))
            }

            post { subscribe() }

            get("/{showId}") {
                val showId = call.parameters["showId"]?.toIntOrNull()
                    ?: return@get call.respond(HttpStatusCode.BadRequest, PodcastApiError("Invalid show id", "invalid_id"))
                val userId = call.userId
                val found = withContext(Dispatchers.IO) {
                    PodcastSubscriptionRepository.find(userId, showId)?.let { sub ->
                        PodcastCatalogRepository.findById(showId)?.let { sub to it }
                    }
                } ?: return@get call.respond(HttpStatusCode.NotFound, PodcastApiError("Not following this show", "not_subscribed"))
                call.respond(subscriptionModel(found.first, found.second, PodcastRefresh.current()))
            }

            delete("/{showId}") {
                val showId = call.parameters["showId"]?.toIntOrNull()
                    ?: return@delete call.respond(HttpStatusCode.BadRequest, PodcastApiError("Invalid show id", "invalid_id"))
                val userId = call.userId
                val removed = withContext(Dispatchers.IO) { PodcastSubscriptionRepository.unsubscribe(userId, showId) }
                if (removed) call.libraryChanged(LibraryTopic.PODCAST_FOLLOWS)
                call.respond(HttpStatusCode.NoContent)
            }

            post("/{showId}/refresh") { refreshNow() }
        }
    }
}

/** How a lookup through the shared YouTube gate ended */
internal sealed interface GatedLookup<out T> {
    data class Done<T>(val value: T) : GatedLookup<T>
    /** Not sent (or not answered): YouTube is cooling down after a 429, or the gate stayed busy for too long */
    data class Unavailable(val coolingDown: Boolean, val retryAfterSeconds: Int) : GatedLookup<Nothing>
    /** YouTube or the network failed (the 429 case is [Unavailable]) */
    data object Failed : GatedLookup<Nothing>
}

/** How long a request may wait for its turn at the gate plus its own exchange. Tests lower it. */
internal var gatedLookupBudgetMs: Long = 45_000L

/**
 * Runs one podcast lookup (search, link resolution). The pacing itself happens where the HTTP requests are
 * made (`HttpInnerTubeTransport`, one turn per request, at the server's shared [RequestGate]); this is the part
 * that belongs to the route. No database transaction is open around it.
 *
 * - During a cooldown nothing is sent. The transport checks again right before each request, so lookups that
 *   queued before a 429 are refused too ([YouTubeCooldownException]).
 * - Not found, invalid input and other failures never start a cooldown; only the transport that received an
 *   upstream 429 does, never anything above it.
 * - Waiting is cancellable and limited by [gatedLookupBudgetMs]; a full line answers `lookup_busy` at once.
 */
internal suspend fun <T> viaYouTubeGate(lookup: suspend () -> T): GatedLookup<T> {
    val gate = PodcastRefresh.current().gate
    fun cooling(remainingMs: Long = gate.cooldownRemainingMs()) =
        GatedLookup.Unavailable(true, ((remainingMs + 999) / 1000).toInt().coerceAtLeast(1))
    if (gate.cooldownRemainingMs() > 0) return cooling()
    return try {
        withTimeout(gatedLookupBudgetMs) {
            try {
                GatedLookup.Done(lookup())
            } catch (e: YouTubeCooldownException) {
                cooling(e.remainingMs)
            } catch (e: YouTubeGateBusyException) {
                GatedLookup.Unavailable(coolingDown = false, retryAfterSeconds = 5)
            } catch (e: PodcastSourceException) {
                if (e.httpStatus == 429) {
                    // The transport that received the 429 has started the cooldown; nothing above it does
                    cooling()
                } else {
                    GatedLookup.Failed
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                GatedLookup.Failed
            }
        }
    } catch (e: TimeoutCancellationException) {
        GatedLookup.Unavailable(coolingDown = false, retryAfterSeconds = 5)
    }
}

private suspend fun ApplicationCall.respondUnavailable(r: GatedLookup.Unavailable) {
    response.header(HttpHeaders.RetryAfter, r.retryAfterSeconds.toString())
    respond(
        HttpStatusCode.ServiceUnavailable,
        PodcastApiError(
            if (r.coolingDown) "YouTube is asking us to slow down. Try again later." else "Too many lookups are waiting. Try again shortly.",
            if (r.coolingDown) "youtube_cooling_down" else "lookup_busy",
            retryAfterSeconds = r.retryAfterSeconds,
        ),
    )
}

private fun subscriptionModel(
    sub: PodcastSubscriptionRepository.Subscription,
    show: PodcastShowModel,
    refresher: PodcastRefresher,
) = PodcastSubscriptionModel(
    showId = show.id,
    show = show,
    addedVia = sub.addedVia,
    subscribedAt = sub.subscribedAt.toString(),
    refresh = refresher.info(show.id),
)

private suspend fun PipelineContext<Unit, ApplicationCall>.subscribe() {
    val request = runCatching { call.receive<PodcastSubscribeRequest>() }.getOrNull()
        ?: return call.respond(HttpStatusCode.BadRequest, PodcastApiError("Send a showId, a url or an indexId", "invalid_request"))
    if (listOfNotNull(request.showId, request.url, request.indexId).size != 1) {
        return call.respond(HttpStatusCode.BadRequest, PodcastApiError("Send one of showId, url or indexId", "invalid_request"))
    }
    val userId = call.userId
    val now = LocalDateTime.now()

    val result = if (request.indexId != null) {
        val listed = withContext(Dispatchers.IO) { runCatching { PodcastDirectory.store.find(request.indexId) }.getOrNull() }
            ?: return call.respond(HttpStatusCode.NotFound, PodcastApiError("Show not found", "not_found"))
        withContext(Dispatchers.IO) { PodcastSubscriptionRepository.subscribeListed(userId, listed.first, listed.second, now) }
    } else if (request.showId != null) {
        withContext(Dispatchers.IO) { PodcastSubscriptionRepository.subscribeFlagged(userId, request.showId, now) }
    } else {
        val target = PodcastUrl.parse(request.url.orEmpty())
            ?: return call.respond(HttpStatusCode.BadRequest, PodcastApiError("Not a supported YouTube playlist or channel link", "invalid_url"))
        // Channels and @handles can't be followed (no episode source for them yet), so no lookup either
        if (target !is PodcastUrlTarget.Playlist) {
            return call.respond(HttpStatusCode.Conflict, PodcastApiError("Channels can't be followed as podcasts yet", "unsupported_source"))
        }
        // The lookup happens here, before and outside the database transaction
        val show = when (val r = viaYouTubeGate { PodcastSources.current().resolve(target) }) {
            is GatedLookup.Done -> r.value
            is GatedLookup.Unavailable -> return call.respondUnavailable(r)
            GatedLookup.Failed -> return call.respond(HttpStatusCode.BadGateway, PodcastApiError("Couldn't look up that link. Try again.", "upstream"))
        } ?: return call.respond(HttpStatusCode.NotFound, PodcastApiError("Couldn't find a show at that link", "not_found"))
        if (show.isPodcastShowPage == false && !request.override) {
            return call.respond(
                HttpStatusCode.Conflict,
                PodcastApiError("YouTube doesn't mark this as a podcast. Follow it anyway?", "needs_override", evidence = false),
            )
        }
        withContext(Dispatchers.IO) { PodcastSubscriptionRepository.subscribeManual(userId, show, now) }
    }

    when (result) {
        is PodcastSubscriptionRepository.Result.Created, is PodcastSubscriptionRepository.Result.Existing -> {
            val created = result is PodcastSubscriptionRepository.Result.Created
            val sub = if (result is PodcastSubscriptionRepository.Result.Created) result.subscription
            else (result as PodcastSubscriptionRepository.Result.Existing).subscription
            if (created) call.libraryChanged(LibraryTopic.PODCAST_FOLLOWS)
            val refresher = PodcastRefresh.current()
            val (show, due) = withContext(Dispatchers.IO) {
                val s = PodcastCatalogRepository.findById(sub.showId)!!
                val state = PodcastEpisodeRepository.refreshState(sub.showId)
                s to (created && (state?.nextRefreshAt == null || !state.nextRefreshAt.isAfter(now)))
            }
            if (due) refresher.requestFirstSync(sub.showId, userId)
            call.respond(if (created) HttpStatusCode.Created else HttpStatusCode.OK, subscriptionModel(sub, show, refresher))
        }
        PodcastSubscriptionRepository.Result.LimitReached ->
            call.respond(HttpStatusCode.Conflict, PodcastApiError("You can follow at most ${PodcastSubscriptionRepository.MAX_SUBSCRIPTIONS} podcasts", "subscription_limit"))
        PodcastSubscriptionRepository.Result.ShowMissing ->
            call.respond(HttpStatusCode.NotFound, PodcastApiError("Show not found", "not_found"))
        PodcastSubscriptionRepository.Result.NotFlagged ->
            call.respond(HttpStatusCode.Conflict, PodcastApiError("YouTube hasn't flagged this show as a podcast. Add it by its link instead.", "not_flagged"))
        PodcastSubscriptionRepository.Result.Unsupported ->
            call.respond(HttpStatusCode.Conflict, PodcastApiError("Channels can't be followed as podcasts yet", "unsupported_source"))
    }
}

/** Longer than any video id or feed episode id */
private const val MAX_EPISODE_ID = 100
/** How many episodes one request for details may name */
private const val MAX_EPISODE_IDS = 20

private suspend fun PipelineContext<Unit, ApplicationCall>.refreshNow() {
    val showId = call.parameters["showId"]?.toIntOrNull()
        ?: return call.respond(HttpStatusCode.BadRequest, PodcastApiError("Invalid show id", "invalid_id"))
    val userId = call.userId
    val followed = withContext(Dispatchers.IO) { PodcastSubscriptionRepository.isSubscribed(userId, showId) }
    if (!followed) return call.respond(HttpStatusCode.NotFound, PodcastApiError("Not following this show", "not_subscribed"))

    val refresher = PodcastRefresh.current()
    when (val r = withContext(Dispatchers.IO) { refresher.requestRefresh(showId, userId) }) {
        RefreshRequest.Queued, RefreshRequest.AlreadyQueued -> {
            val until = refresher.cooldownUntil()
            call.respond(
                HttpStatusCode.Accepted,
                if (until == null) PodcastRefreshResponse("queued") else PodcastRefreshResponse("cooling_down", notBefore = until.toString()),
            )
        }
        RefreshRequest.Refreshing -> call.respond(HttpStatusCode.Accepted, PodcastRefreshResponse("refreshing"))
        is RefreshRequest.QueueFull -> {
            call.response.header(HttpHeaders.RetryAfter, r.retryAfterSeconds.toString())
            call.respond(HttpStatusCode.ServiceUnavailable, PodcastApiError("Too many refreshes are waiting. Try again shortly.", "refresh_queue_full", retryAfterSeconds = r.retryAfterSeconds))
        }
        is RefreshRequest.TooManyPending ->
            call.respond(HttpStatusCode.TooManyRequests, PodcastApiError("You already have ${r.limit} refreshes waiting", "too_many_pending_refreshes"))
        is RefreshRequest.TooSoon -> {
            call.response.header(HttpHeaders.RetryAfter, r.retryAfterSeconds.toString())
            call.respond(HttpStatusCode.TooManyRequests, PodcastApiError("This show was refreshed a moment ago", "refresh_too_soon", retryAfterSeconds = r.retryAfterSeconds))
        }
    }
}

private suspend fun PipelineContext<Unit, ApplicationCall>.episodeList() {
    val showId = call.parameters["id"]?.toIntOrNull()
        ?: return call.respond(HttpStatusCode.BadRequest, PodcastApiError("Invalid show id", "invalid_id"))
    val limit = call.parameters["limit"]?.let { it.toIntOrNull() ?: return call.respond(HttpStatusCode.BadRequest, PodcastApiError("Invalid limit", "invalid_limit")) } ?: 50
    if (limit !in 1..200) return call.respond(HttpStatusCode.BadRequest, PodcastApiError("limit must be 1 to 200", "invalid_limit"))
    val includeAll = when (call.parameters["include"]) {
        null, "" -> false
        "all" -> true
        else -> return call.respond(HttpStatusCode.BadRequest, PodcastApiError("include can only be \"all\"", "invalid_include"))
    }
    val newestFirst = when (call.parameters["order"]) {
        null, "", "newest" -> true
        "oldest" -> false
        else -> return call.respond(HttpStatusCode.BadRequest, PodcastApiError("order can only be \"newest\" or \"oldest\"", "invalid_order"))
    }
    // Episodes that are only in a show's feed are for an app that knows how to play them
    val withFeed = call.parameters["feed"] == "1"
    val cursor = call.parameters["cursor"]?.takeIf { it.isNotEmpty() }
    if (cursor != null && cursor.length > 200) return call.respond(HttpStatusCode.BadRequest, PodcastApiError("Invalid cursor", "invalid_cursor"))

    val userId = call.userId
    // Episodes are only for people who follow the show
    val followed = withContext(Dispatchers.IO) { PodcastSubscriptionRepository.isSubscribed(userId, showId) }
    if (!followed) return call.respond(HttpStatusCode.NotFound, PodcastApiError("Not following this show", "not_subscribed"))

    when (val page = withContext(Dispatchers.IO) { PodcastEpisodeRepository.list(showId, includeAll, limit, cursor, newestFirst, withFeed) }) {
        is PodcastEpisodeRepository.Page.Ok ->
            call.respond(PodcastEpisodeListResponse(showId, page.generation, page.episodes, page.nextCursor))
        is PodcastEpisodeRepository.Page.Stale ->
            call.respond(HttpStatusCode.Conflict, PodcastApiError("The list changed. Start again from the beginning.", "stale_cursor", generation = page.generation))
        PodcastEpisodeRepository.Page.BadCursor ->
            call.respond(HttpStatusCode.BadRequest, PodcastApiError("Invalid cursor", "invalid_cursor"))
        PodcastEpisodeRepository.Page.NoShow ->
            call.respond(HttpStatusCode.NotFound, PodcastApiError("Show not found", "not_found"))
    }
}

/** So search can leave out the YouTube playlists that are already one of these shows */
private fun withLinkedPlaylists(userId: Int, shows: List<PodcastDirectoryShow>): List<PodcastDirectoryShow> {
    val feeds = shows.associate { it.indexId to runCatching { PodcastDirectory.store.find(it.indexId)?.second }.getOrNull() }
    val linked = PodcastFeedShowRepository.linkedPlaylists(userId, feeds.values.filterNotNull())
    return shows.map { it.copy(youtubePlaylistId = linked[feeds[it.indexId]]) }
}
