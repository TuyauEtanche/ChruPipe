package com.chrupipe.features.subscription

import com.chrupipe.features.subscription.repository.FeedRepository
import com.chrupipe.features.subscription.repository.SubscriptionRepository
import com.chrupipe.models.VideoModel
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withTimeoutOrNull
import com.chrupipe.services.youtube.RequestGate
import com.chrupipe.services.youtube.gateRefusal
import org.slf4j.LoggerFactory
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong
import com.chrupipe.services.ChannelBrowse
import com.chrupipe.services.youtube.ChannelLookup
import com.chrupipe.util.traceForLog

/**
 * Keeps the subscription feed up to date in the background.
 *
 * Every [intervalMs] it re-fetches channels whose cached videos are older than
 * the interval and stores the results in the database, so GET /feed is a plain
 * database read and never waits on YouTube.
 *
 * Configuration (environment variables):
 *   FEED_REFRESH_INTERVAL_MINUTES  how often a channel is re-fetched (default 30)
 *   FEED_REFRESH_CONCURRENCY       channels fetched at once (default 4)
 *   FEED_VIDEOS_PER_CHANNEL        videos kept per channel (default 15)
 */
object FeedRefresher {

    private val log = LoggerFactory.getLogger(FeedRefresher::class.java)

    private fun envInt(name: String, default: Int) =
        System.getenv(name)?.toIntOrNull()?.takeIf { it > 0 } ?: default

    private val intervalMs = envInt("FEED_REFRESH_INTERVAL_MINUTES", 30) * 60_000L
    private val concurrency = envInt("FEED_REFRESH_CONCURRENCY", 4)
    val videosPerChannel = envInt("FEED_VIDEOS_PER_CHANNEL", 15)

    /** How often the loop wakes up to look for stale channels. */
    private const val TICK_MS = 60_000L

    private val wakeUp = Channel<Boolean>(Channel.CONFLATED) // value = force refresh all
    private val runLock = Mutex()
    private val dbWriteLock = Mutex() // SQLite allows one writer at a time

    private val refreshing = AtomicBoolean(false)
    private val pending = AtomicInteger(0)
    private val lastRunFinishedAt = AtomicLong(0)
    private var job: Job? = null

    data class Status(val refreshing: Boolean, val pendingChannels: Int, val lastRefreshAt: Long)

    fun status() = Status(refreshing.get(), pending.get(), lastRunFinishedAt.get())

    /** Start the background loop. Safe to call more than once. */
    fun start(scope: CoroutineScope) {
        if (job?.isActive == true) return
        // Everything below is background work for the shared YouTube gate: a person searching goes first
        job = scope.launch(Dispatchers.IO + com.chrupipe.services.youtube.RequestGate.background()) {
            log.info("Feed refresher started (interval ${intervalMs / 60_000} min, concurrency $concurrency)")
            var force = false
            while (isActive) {
                try {
                    refreshStale(force)
                } catch (e: Exception) {
                    log.warn("Feed refresh cycle failed: {}", e.traceForLog())
                }
                // Sleep until the next tick, or until someone calls requestRefresh().
                force = withTimeoutOrNull(TICK_MS) { wakeUp.receive() } ?: false
            }
        }
    }

    /**
     * Ask the loop to run now. With force = false only channels that were never
     * fetched or are stale get fetched (e.g. right after subscribing).
     */
    fun requestRefresh(force: Boolean = false) {
        wakeUp.trySend(force)
    }

    private suspend fun refreshStale(force: Boolean) = runLock.withLock {
        // Channels from every profile; each user's feed is filtered to their own subscriptions
        val urls = SubscriptionRepository.allChannelUrls()
        dbWriteLock.withLock { FeedRepository.pruneExcept(urls) }

        val now = System.currentTimeMillis()
        val lastFetched = FeedRepository.lastFetchedTimes()
        fillMissingAvatars()

        val due = urls.distinct()
            .filter { force || now - (lastFetched[it] ?: 0L) >= intervalMs }
            // Never-fetched channels first, then the stalest.
            .sortedBy { lastFetched[it] ?: 0L }

        if (due.isEmpty()) return@withLock

        refreshing.set(true)
        pending.set(due.size)
        log.info("Refreshing feed for ${due.size} of ${urls.size} channels")
        try {
            val limiter = Semaphore(concurrency)
            coroutineScope {
                due.map { url ->
                    async {
                        limiter.withPermit { refreshChannel(url) }
                        pending.decrementAndGet()
                    }
                }.awaitAll()
            }
        } finally {
            refreshing.set(false)
            pending.set(0)
            lastRunFinishedAt.set(System.currentTimeMillis())
        }
    }

    /** Where a channel's videos come from; tests replace it */
    internal var fetchChannelFeed: (String, Int) -> List<VideoModel> = ChannelLookup::getChannelFeed

    /** The gate whose cooldown a refresh waits out (the server's shared one) */
    internal var gate: RequestGate = RequestGate.shared

    /** Channels put off because the shared YouTube gate was cooling down or full (they stay due; no failure is recorded) */
    internal val deferredByGate = AtomicInteger(0)

    /**
     * A channel that couldn't be fetched because the shared gate refused to send (cooldown, full queue) is not a
     * failed channel: nothing is recorded, it stays due, and the next tick tries it again.
     */
    internal suspend fun refreshChannel(url: String) {
        if (gate.cooldownRemainingMs() > 0) {
            deferredByGate.incrementAndGet()
            return
        }
        val fetchedAt = System.currentTimeMillis()
        try {
            val videos = withDurations(url, fetchChannelFeed(url, videosPerChannel))
            dbWriteLock.withLock { FeedRepository.replaceChannel(url, videos, fetchedAt) }
        } catch (e: Exception) {
            e.gateRefusal()?.let {
                deferredByGate.incrementAndGet()
                log.debug("A feed refresh was put off")
                return
            }
            log.debug("A feed fetch failed: {}", e.javaClass.simpleName)
            dbWriteLock.withLock { FeedRepository.markFailed(url, fetchedAt, e.message ?: e.javaClass.simpleName) }
        }
    }

    /** The first page of a channel's Videos tab, and of its Live tab; tests replace them */
    internal var fetchChannelVideos: (String) -> List<VideoModel> = { ChannelLookup.getChannel(it).videos }
    internal var fetchLiveVideos: (String) -> List<VideoModel> = ChannelBrowse::liveVideos

    /** A "members first" video becomes public later, so a flagged one is looked at again this often */
    private const val MEMBERS_RECHECK_MS = 6 * 60 * 60_000L
    private val membersCheckedAt = java.util.concurrent.ConcurrentHashMap<String, Long>()

    /** A lookup that couldn't settle some videos (a tab unreadable or empty): when, and which ones */
    private class Unsettled(val at: Long, val ids: Set<String>)
    private val unsettled = java.util.concurrent.ConcurrentHashMap<String, Unsettled>()
    private const val UNSETTLED_RETRY_MS = 6 * 60 * 60_000L

    /**
     * Channel RSS feeds don't include video length, or say which videos are
     * members-only. Both are filled in here, in the background, so the Feed and
     * Home pages never wait for them:
     *
     *  1. Videos we already know keep both from the previous refresh.
     *  2. Only if a channel has new, not-yet-checked videos do we load its
     *     Videos tab once (one extra request pair, and only when it uploads),
     *     plus its Live tab if some of them aren't in there (past streams).
     *
     * duration -1 = not checked yet, 0 = checked but unknown (Shorts, upcoming
     * premieres, older videos outside the tabs). The UI hides the badge for both.
     */
    internal fun withDurations(channelUrl: String, fresh: List<VideoModel>): List<VideoModel> {
        val known = FeedRepository.getChannelVideos(channelUrl).associateBy { it.id }
        val videos = fresh.map { video ->
            val previous = known[video.id] ?: return@map video
            val carried = video.copy(isMembersOnly = video.isMembersOnly ?: previous.isMembersOnly)
            if (video.duration < 0 && previous.duration >= 0) {
                carried.copy(duration = previous.duration, isLive = video.isLive || previous.isLive)
            } else carried
        }

        fun unchecked(video: VideoModel) = !video.isShort && (video.duration < 0 || video.isMembersOnly == null)
        // Shorts are never looked up; their length is marked as checked
        fun shortsDone(list: List<VideoModel>) = list.map { if (it.isShort && it.duration < 0) it.copy(duration = 0) else it }

        val now = System.currentTimeMillis()
        val recheck = videos.any { it.isMembersOnly == true } &&
            now - (membersCheckedAt[channelUrl] ?: 0L) >= MEMBERS_RECHECK_MS
        // Videos an earlier lookup couldn't settle wait a while; a new upload is looked up right away
        val waiting = unsettled[channelUrl]?.takeIf { now - it.at < UNSETTLED_RETRY_MS }?.ids.orEmpty()
        if (videos.none { unchecked(it) && it.id !in waiting } && !recheck) return shortsDone(videos)

        val fromTab = try {
            fetchChannelVideos(channelUrl).associateBy { it.id }
        } catch (e: Exception) {
            log.debug("Couldn't load durations: {}", e.javaClass.simpleName)
            return videos // leave as -1 so the next refresh tries again
        }
        membersCheckedAt[channelUrl] = now

        var liveFailed = false
        // A flagged past stream is only in the Live tab, so a recheck needs that one too
        val needsLive = videos.any { (unchecked(it) || it.isMembersOnly == true) && !it.isShort && it.id !in fromTab }
        val fromLive = if (!needsLive) emptyMap() else try {
            fetchLiveVideos(channelUrl).associateBy { it.id }
        } catch (e: Exception) {
            log.debug("Couldn't load past streams: {}", e.javaClass.simpleName)
            liveFailed = true
            emptyMap()
        }

        val result = shortsDone(videos.map { video ->
            val match = fromTab[video.id] ?: fromLive[video.id]
            if (match == null) {
                // Not listed: checked, unless a tab couldn't be read
                if (!unchecked(video) || liveFailed || fromTab.isEmpty()) return@map video
                return@map video.copy(duration = video.duration.coerceAtLeast(0), isMembersOnly = video.isMembersOnly ?: false)
            }
            val checked = video.copy(isMembersOnly = match.isMembersOnly ?: false)
            when {
                video.duration >= 0 -> checked
                match.isLive -> checked.copy(duration = 0, isLive = true)
                else -> checked.copy(duration = match.duration.coerceAtLeast(0), isShort = video.isShort || match.isShort)
            }
        })
        val left = result.filter(::unchecked).map { it.id }.toSet()
        if (left.isEmpty()) unsettled.remove(channelUrl) else unsettled[channelUrl] = Unsettled(now, left)
        return result
    }

    /**
     * Channels subscribed from a video page (or imported from a text list)
     * have no picture saved. Look them up here, in the background.
     */
    private val avatarAttempts = java.util.concurrent.ConcurrentHashMap<String, Long>()

    private suspend fun fillMissingAvatars() {
        val now = System.currentTimeMillis()
        for (channelUrl in SubscriptionRepository.missingAvatars()) {
            // Retry a failed lookup at most once per refresh interval, not every minute
            val last = avatarAttempts[channelUrl]
            if (last != null && now - last < intervalMs) continue
            avatarAttempts[channelUrl] = now
            val avatar = try {
                ChannelLookup.getChannelAvatar(channelUrl)
            } catch (e: Exception) {
                if (e.gateRefusal() != null) {
                    avatarAttempts.remove(channelUrl)   // not tried: try again once the gate allows
                    break
                }
                log.debug("Couldn't load an avatar: {}", e.javaClass.simpleName)
                continue
            }
            if (avatar.isNotBlank()) {
                dbWriteLock.withLock { SubscriptionRepository.setAvatar(channelUrl, avatar) }
            }
        }
    }
}
