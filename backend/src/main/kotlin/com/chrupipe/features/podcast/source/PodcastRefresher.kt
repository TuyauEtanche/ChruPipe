package com.chrupipe.features.podcast.source

import com.chrupipe.features.podcast.repository.PodcastCatalogRepository
import com.chrupipe.features.podcast.repository.PodcastEpisodeRepository
import com.chrupipe.features.podcast.repository.PodcastFeedShowRepository
import com.chrupipe.features.podcast.PodcastRefreshInfo
import kotlinx.coroutines.*
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.slf4j.LoggerFactory
import java.time.Instant
import java.time.LocalDateTime
import java.time.ZoneId
import kotlin.random.Random
import com.chrupipe.services.youtube.RequestGate
import com.chrupipe.util.traceForLog

/** What asking for a refresh did */
sealed interface RefreshRequest {
    data object Queued : RefreshRequest
    data object AlreadyQueued : RefreshRequest
    data object Refreshing : RefreshRequest
    /** Nothing could be queued: only user-triggered work is waiting and the queue is full */
    data class QueueFull(val retryAfterSeconds: Int) : RefreshRequest
    data class TooManyPending(val limit: Int) : RefreshRequest
    data class TooSoon(val retryAfterSeconds: Int) : RefreshRequest
}

/**
 * Keeps followed shows' episodes up to date: one refresh at a time, user-triggered work
 * ahead of scheduled work, YouTube asked politely (see [RequestGate]).
 *
 * The queue lives in memory, the schedule does not: `next_refresh_at` is stored with each
 * show, so after a restart (or a displaced queue entry) due work is simply found again. A
 * manual refresh also stores its intent there. A cancelled or interrupted refresh writes
 * nothing, so it stays due and is not counted as an attempt or a failure.
 *
 * Environment: PODCAST_REFRESH_INTERVAL_MINUTES (default 60).
 */
class PodcastRefresher(
    private val source: () -> PodcastSource = { PodcastSources.current() },
    val gate: RequestGate = RequestGate.shared,
    private val limits: WalkLimits = WalkLimits(),
    private val intervalMs: Long = (System.getenv("PODCAST_REFRESH_INTERVAL_MINUTES")?.toLongOrNull()?.takeIf { it > 0 } ?: 60L) * 60_000L,
    private val clock: () -> LocalDateTime = { LocalDateTime.now() },
    private val random: Random = Random.Default,
    private val queueCapacity: Int = QUEUE_CAPACITY,
    private val maxPendingPerUser: Int = MAX_PENDING_PER_USER,
    private val manualCooldownMs: Long = MANUAL_COOLDOWN_MS,
    private val tickMs: Long = 60_000L,
    private val startupDelayMs: Long = 30_000L,
    private val descriptionBatch: Int = DESCRIPTION_BATCH,
    private val feeds: PodcastFeedSource = HttpPodcastFeedSource(),
) {
    private val log = LoggerFactory.getLogger(PodcastRefresher::class.java)

    /** [interactive]: a person asked for this refresh just now (its YouTube requests go before background work) */
    private class Entry(val showId: Int, val userId: Int?, val interactive: Boolean = false)

    private val lock = Any()
    private val userLane = LinkedHashMap<Int, Entry>()
    private val scheduledLane = LinkedHashMap<Int, Entry>()
    private var inFlight: Int? = null
    private val dbWriteLock = Mutex()   // SQLite allows one writer at a time
    private val wake = Channel<Unit>(Channel.CONFLATED)
    private var job: Job? = null

    private val feedShows = FeedShowRefresh(
        source, feeds, gate, limits, intervalMs, clock, random,
        write = { block -> withContext(NonCancellable + Dispatchers.IO) { dbWriteLock.withLock { block() } } },
    )

    // ── Asking for refreshes ─────────────────────────────────

    /** A person asked for this show to be refreshed now */
    fun requestRefresh(showId: Int, userId: Int): RefreshRequest {
        val now = clock()
        PodcastEpisodeRepository.refreshState(showId)?.lastAttemptAt?.let { last ->
            val waitMs = manualCooldownMs - java.time.Duration.between(last, now).toMillis()
            if (waitMs > 0) return RefreshRequest.TooSoon(((waitMs + 999) / 1000).toInt())
        }
        val result = enqueueUser(showId, userId, enforcePerUserCap = true, interactive = true)
        // Whatever happens to the queue, the request must not be lost: the show stays due
        if (result !is RefreshRequest.TooManyPending) PodcastEpisodeRepository.markDue(showId, now)
        return result
    }

    /** A profile just followed this show: refresh it soon. Best effort; the show stays due either way. */
    fun requestFirstSync(showId: Int, userId: Int): Boolean =
        when (enqueueUser(showId, userId, enforcePerUserCap = false, interactive = false)) {
            RefreshRequest.Queued, RefreshRequest.AlreadyQueued, RefreshRequest.Refreshing -> true
            else -> false
        }

    private fun enqueueUser(showId: Int, userId: Int, enforcePerUserCap: Boolean, interactive: Boolean): RefreshRequest = synchronized(lock) {
        if (inFlight == showId) return RefreshRequest.Refreshing   // already running, at the priority it started with
        userLane[showId]?.let { queued ->
            // A person asking for what is already waiting (a first sync, say) makes it theirs: same place, interactive priority
            if (interactive && !queued.interactive) userLane[showId] = Entry(showId, queued.userId ?: userId, interactive = true)
            return RefreshRequest.AlreadyQueued
        }
        if (enforcePerUserCap && userLane.values.count { it.userId == userId } >= maxPendingPerUser) {
            return RefreshRequest.TooManyPending(maxPendingPerUser)
        }
        // Waiting as scheduled work: promote it (same place in the queue count)
        if (scheduledLane.remove(showId) != null) {
            userLane[showId] = Entry(showId, userId, interactive)
            wake.trySend(Unit)
            return RefreshRequest.Queued
        }
        if (userLane.size + scheduledLane.size >= queueCapacity) {
            // Scheduled work can be displaced (it is found again from next_refresh_at); a person's request can't
            val displaced = scheduledLane.keys.lastOrNull()
                ?: return RefreshRequest.QueueFull(retryAfterSeconds = 30)
            scheduledLane.remove(displaced)
        }
        userLane[showId] = Entry(showId, userId, interactive)
        wake.trySend(Unit)
        RefreshRequest.Queued
    }

    /** Scheduled work never displaces anything: when the queue is full it simply waits to be found again */
    fun enqueueScheduled(showId: Int): Boolean = synchronized(lock) {
        if (inFlight == showId || userLane.containsKey(showId) || scheduledLane.containsKey(showId)) return false
        if (userLane.size + scheduledLane.size >= queueCapacity) return false
        scheduledLane[showId] = Entry(showId, null)
        true
    }

    fun isRefreshing(showId: Int): Boolean = synchronized(lock) { inFlight == showId }

    fun isQueued(showId: Int): Boolean = synchronized(lock) { userLane.containsKey(showId) || scheduledLane.containsKey(showId) }

    fun queueSize(): Int = synchronized(lock) { userLane.size + scheduledLane.size }

    fun cooldownUntil(): LocalDateTime? =
        gate.cooldownRemainingMs().takeIf { it > 0 }?.let { toLocal(gate.cooldownUntilMs()) }

    /** The refresh block of a show, as the API reports it */
    fun info(showId: Int): PodcastRefreshInfo {
        val s = PodcastEpisodeRepository.refreshState(showId)
        return PodcastRefreshInfo(
            status = s?.status ?: "never",
            lastRefreshedAt = s?.lastRefreshedAt?.toString(),
            lastAttemptAt = s?.lastAttemptAt?.toString(),
            nextRefreshAt = s?.nextRefreshAt?.toString(),
            error = s?.error,
            refreshing = isRefreshing(showId),
            queued = isQueued(showId),
        )
    }

    // ── Doing the work ───────────────────────────────────────

    /** Finds due shows and queues them as scheduled work */
    fun tick() {
        for (id in PodcastEpisodeRepository.dueShows(clock(), DUE_BATCH)) enqueueScheduled(id)
    }

    private fun pop(): Entry? = synchronized(lock) {
        val next = userLane.keys.firstOrNull()?.let { userLane.remove(it) }
            ?: scheduledLane.keys.firstOrNull()?.let { scheduledLane.remove(it) }
        inFlight = next?.showId
        next
    }

    /** Refreshes the next show in line. @return false when nothing was waiting. */
    suspend fun processNext(): Boolean {
        val entry = pop() ?: return false
        try {
            refresh(entry.showId, entry.interactive)
        } finally {
            synchronized(lock) { inFlight = null }
        }
        return true
    }

    /** Refreshes everything queued (tests, and a quick catch-up) */
    suspend fun processAll() { while (processNext()) { /* keep going */ } }

    private suspend fun refresh(showId: Int, interactive: Boolean = false) {
        val show = PodcastCatalogRepository.findById(showId) ?: return
        if (!PodcastEpisodeRepository.hasSubscribers(showId)) return
        // Feed-backed shows (#157) have their own steps; the rest of this is a plain YouTube list
        if (PodcastFeedShowRepository.info(showId) != null) {
            try {
                withContext(if (interactive) RequestGate.interactive() else RequestGate.background()) { feedShows.refresh(showId) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                // Recorded with the usual backoff, or it would be tried again (with its YouTube requests) on every tick
                log.warn("Refreshing podcast show {} failed unexpectedly: {}", showId, e.traceForLog())
                withContext(NonCancellable + Dispatchers.IO) {
                    dbWriteLock.withLock {
                        PodcastFeedShowRepository.recordRefresh(
                            showId, WalkResult(RefreshKind.FAILED, RefreshReason.INTERNAL, emptyList(), null), clock(), intervalMs, random,
                        )
                    }
                }
            }
            return
        }
        val ref = ShowRef(show.sourceType, show.sourceId)
        val result = try {
            // Scheduled refreshes and first syncs are background work (a person searching goes first); one a person
            // asked for is interactive. Either way every request takes its turn at the shared gate and obeys its cooldown.
            withContext(if (interactive) RequestGate.interactive() else RequestGate.background()) { EpisodeWalker(source(), gate, limits).walk(ref) }
        } catch (e: CancellationException) {
            throw e   // interrupted: nothing is written, the show stays due
        } catch (e: Exception) {
            log.warn("Refreshing podcast show {} failed unexpectedly: {}", showId, e.traceForLog())
            WalkResult(RefreshKind.FAILED, RefreshReason.INTERNAL, emptyList(), null)
        }
        // The write is all-or-nothing and is not abandoned half way by a cancellation
        withContext(NonCancellable + Dispatchers.IO) {
            dbWriteLock.withLock {
                PodcastEpisodeRepository.applyOutcome(
                    showId, result, clock(), intervalMs, random,
                    cooldownUntil = if (result.throttled) toLocal(gate.cooldownUntilMs()) else null,
                )
            }
        }
        if (result.kind == RefreshKind.COMPLETE || result.kind == RefreshKind.LIMITED) {
            fillDescriptions(showId)
            fillFeedTexts(showId)
        }
        log.debug("Podcast show {} refreshed: {} {} ({} episodes, {} pages)", showId, result.kind, result.reason, result.episodes.size, result.pages)
    }

    /**
     * Descriptions of the newest [descriptionBatch] episodes that lack one: one `player` request each, as background work at
     * the shared gate (which spaces them). Stops at the first error or when the gate is cooling down; what is missing is picked
     * up by the next refresh. Never runs per card or per user request.
     */
    suspend fun fillDescriptions(showId: Int) {
        val videos = PodcastEpisodeRepository.videosLackingDescription(showId, descriptionBatch)
        for (videoId in videos) {
            if (gate.cooldownRemainingMs() > 0) return
            val text = try {
                withContext(RequestGate.background()) { source().episodeDescription(videoId, limits.requestTimeoutMs) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                log.debug("Stopped fetching descriptions for show {}: {}", showId, e.javaClass.simpleName)
                return
            }
            // No description (or an empty one): stored as an empty string so it isn't asked for again on every refresh
            withContext(NonCancellable + Dispatchers.IO) {
                dbWriteLock.withLock { PodcastEpisodeRepository.setDescription(videoId, text.orEmpty(), clock()) }
            }
        }
    }

    /**
     * The texts of the show's own podcast feed, for episodes that have none yet. YouTube descriptions of some shows hold
     * only ads; the feed has the line podcast apps show. Asks the feed only while an episode is unmatched, never YouTube,
     * and never fails the refresh: whatever is missing is picked up by the next one.
     */
    suspend fun fillFeedTexts(showId: Int) {
        try {
            val missing = PodcastEpisodeRepository.episodesLackingFeedText(showId)
            if (missing.isEmpty()) return
            val show = PodcastCatalogRepository.findById(showId) ?: return
            val url = feedUrlOf(showId) ?: return
            val found = FeedMatcher.match(show.title, missing, feeds.items(url)).mapValues { it.value.text }
            if (found.isEmpty()) return
            withContext(NonCancellable + Dispatchers.IO) {
                dbWriteLock.withLock { PodcastEpisodeRepository.setFeedTexts(showId, found) }
            }
        } catch (e: Exception) {
            // Our own time limit is a CancellationException too; only a real cancellation goes on
            currentCoroutineContext().ensureActive()
            log.debug("No feed texts for show {}: {}", showId, e.javaClass.simpleName)
        }
    }

    /** The stored feed address, looked up again now and then (a feed can move), and daily while there is none */
    private suspend fun feedUrlOf(showId: Int): String? {
        val state = PodcastEpisodeRepository.feedState(showId) ?: return null
        val waitDays = if (state.url == null) 1L else FEED_RECHECK_DAYS
        if (state.lookupAt != null && state.lookupAt.plusDays(waitDays).isAfter(clock())) return state.url
        val appleId = AppleLink.showId(PodcastEpisodeRepository.someDescriptions(showId, APPLE_LINK_SAMPLE)) ?: return state.url
        val url = try {
            feeds.feedUrl(appleId)
        } catch (e: Exception) {
            currentCoroutineContext().ensureActive()
            log.debug("Feed lookup for show {} failed: {}", showId, e.javaClass.simpleName)
            null
        }
        withContext(NonCancellable + Dispatchers.IO) {
            dbWriteLock.withLock { PodcastEpisodeRepository.setFeedLookup(showId, url, clock()) }
        }
        return url ?: state.url
    }

    private fun toLocal(epochMs: Long): LocalDateTime =
        LocalDateTime.ofInstant(Instant.ofEpochMilli(epochMs), ZoneId.systemDefault())

    // ── Background loop ──────────────────────────────────────

    /** Start the background loop. Safe to call more than once. */
    fun start(scope: CoroutineScope) {
        if (job?.isActive == true) return
        job = scope.launch(Dispatchers.IO) {
            log.info("Podcast refresher started (interval ${intervalMs / 60_000} min)")
            delay(startupDelayMs)   // let the app settle; due shows are found from the database, nothing is remembered
            var lastTick = Long.MIN_VALUE / 2
            while (isActive) {
                try {
                    if (System.nanoTime() / 1_000_000 - lastTick >= tickMs) {
                        tick()
                        lastTick = System.nanoTime() / 1_000_000
                    }
                    val cooling = gate.cooldownRemainingMs()
                    if (cooling > 0) {
                        delay(minOf(cooling, 30_000L))
                    } else if (!processNext()) {
                        withTimeoutOrNull(5_000) { wake.receive() }
                    }
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    log.warn("Podcast refresh cycle failed: {}", e.traceForLog())
                    delay(5_000)
                }
            }
        }
    }

    companion object {
        const val QUEUE_CAPACITY = 200
        const val MAX_PENDING_PER_USER = 10
        const val MANUAL_COOLDOWN_MS = 5 * 60_000L
        private const val DUE_BATCH = 20
        /** At most this many descriptions are fetched after one refresh */
        const val DESCRIPTION_BATCH = 10
        private const val FEED_RECHECK_DAYS = 30L
        private const val APPLE_LINK_SAMPLE = 20
    }
}

/** The app's refresher; tests put their own here */
object PodcastRefresh {
    @Volatile
    var override: PodcastRefresher? = null
    private val real: PodcastRefresher by lazy { PodcastRefresher() }
    fun current(): PodcastRefresher = override ?: real
}
