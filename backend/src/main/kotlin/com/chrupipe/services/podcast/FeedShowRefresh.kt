package com.chrupipe.services.podcast

import com.chrupipe.database.repositories.PodcastEpisodeRepository
import com.chrupipe.database.repositories.PodcastFeedShowRepository
import kotlinx.coroutines.*
import org.slf4j.LoggerFactory
import java.time.LocalDateTime
import kotlin.random.Random

/**
 * One refresh of a feed-backed show: its feed, its YouTube playlist (found once, by pairing, never by name alone),
 * exact dates for a few videos at a time, then the two put together. Every YouTube request goes through the shared
 * gate as the caller's kind of work; the first refusal ends the YouTube part of this pass.
 */
class FeedShowRefresh(
    private val source: () -> PodcastSource,
    private val feeds: PodcastFeedSource,
    private val gate: RequestGate,
    private val limits: WalkLimits,
    private val intervalMs: Long,
    private val clock: () -> LocalDateTime,
    private val random: Random,
    /** Runs a database write: one at a time, and not abandoned half way */
    private val write: suspend (() -> Unit) -> Unit,
) {
    private val log = LoggerFactory.getLogger(FeedShowRefresh::class.java)

    /** A pass's allowance of `player` requests; [refused] once YouTube said no */
    private class Budget(var left: Int, var refused: Boolean = false)

    suspend fun refresh(showId: Int) {
        val show = PodcastFeedShowRepository.info(showId) ?: return
        val pending = show.mode == PodcastFeedShowRepository.PENDING
        val items = try {
            feeds.items(show.feedUrl)
        } catch (e: Exception) {
            currentCoroutineContext().ensureActive()
            log.debug("Feed of show {} unreadable: {}", showId, e.javaClass.simpleName)
            null
        }
        // A show still served from YouTube keeps refreshing from YouTube also while its feed can't be read
        if (items == null && !pending) return finish(showId, WalkResult(RefreshKind.FAILED, RefreshReason.UPSTREAM, emptyList(), null))

        var playlist = show.playlistId
        if (playlist == null && items != null && (show.playlistLookupAt == null || show.playlistLookupAt.plusDays(LOOKUP_DAYS).isBefore(clock()))) {
            try {
                playlist = findPlaylist(show.title, items)
                val found = playlist
                write { PodcastFeedShowRepository.setPlaylistLookup(showId, found, clock()) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                log.debug("Playlist search for show {} stopped: {}", showId, e.javaClass.simpleName)
            }
        }
        val walk = playlist?.let { EpisodeWalker(source(), gate, limits).walk(ShowRef(SourceType.YT_PLAYLIST, it)) }
        val budget = Budget(DATES_PER_PASS, refused = walk?.throttled == true)

        if (pending) {
            // Still the plain YouTube list, until every video in it has been dated
            write {
                if (walk != null) PodcastEpisodeRepository.applyOutcome(
                    showId, walk, clock(), intervalMs, random,
                    cooldownUntil = if (walk.throttled) cooldownEnd() else null,
                )
            }
            dateListed(showId, budget)
            val ready = items != null && PodcastFeedShowRepository.videosLackingDate(showId).isEmpty() &&
                PodcastFeedShowRepository.listedVideos(showId).isNotEmpty()
            if (ready) write { PodcastFeedShowRepository.merge(showId, items!!, walk, emptyList(), clock()) }
            return
        }

        val listed = PodcastFeedShowRepository.listedVideos(showId)
        val today = clock().toLocalDate()
        val unlisted = walk?.episodes.orEmpty().filter { it.videoId !in listed }
            .sortedByDescending { RelativeDate.parse(it.publishedText, today)?.date ?: java.time.LocalDate.MIN }
        val added = ArrayList<PodcastFeedShowRepository.NewVideo>()
        for (episode in unlisted) {
            val details = details(episode.videoId, budget) ?: break
            added += PodcastFeedShowRepository.NewVideo(episode, details)
        }
        dateListed(showId, budget)
        write { PodcastFeedShowRepository.merge(showId, items!!, walk, added, clock()) }
        finish(showId, walk ?: WalkResult(RefreshKind.COMPLETE, null, emptyList(), null))
    }

    private suspend fun finish(showId: Int, result: WalkResult) = write {
        PodcastFeedShowRepository.recordRefresh(
            showId, result, clock(), intervalMs, random, cooldownUntil = if (result.throttled) cooldownEnd() else null,
        )
    }

    private fun cooldownEnd(): LocalDateTime = clock().plusNanos(gate.cooldownRemainingMs() * 1_000_000)

    private suspend fun dateListed(showId: Int, budget: Budget) {
        for (videoId in PodcastFeedShowRepository.videosLackingDate(showId)) {
            val details = details(videoId, budget) ?: return
            write { PodcastFeedShowRepository.setDetails(showId, videoId, details, clock()) }
        }
    }

    /** Null once the pass's allowance is used up or YouTube refused */
    private suspend fun details(videoId: String, budget: Budget): EpisodeDetails? {
        if (budget.refused || budget.left <= 0 || gate.cooldownRemainingMs() > 0) return null
        budget.left--
        return try {
            source().episodeDetails(videoId, limits.requestTimeoutMs)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            budget.refused = true
            log.debug("Stopped dating videos: {}", e.javaClass.simpleName)
            null
        }
    }

    /**
     * The show's playlist among YouTube's podcast results for its title: one whose newest videos are this feed's
     * episodes (at least 5 of the 10 newest pair, all of them when there are fewer than 5, 3 at least). Null when none
     * is; a failure throws, so that it isn't remembered as "none".
     */
    internal suspend fun findPlaylist(title: String, items: List<FeedItem>): String? {
        val candidates = source().search(title, null).podcasts.distinctBy { it.id }.take(CANDIDATES)
        val feed = items.filter { it.guid.isNotEmpty() }.distinctBy { it.guid }.map { PairItem(it.guid, it.title, it.date, it.durationSeconds) }
        val today = clock().toLocalDate()
        for (candidate in candidates) {
            val newest = source().episodePage(ShowRef(SourceType.YT_PLAYLIST, candidate.id), null, limits.requestTimeoutMs).episodes
                .sortedByDescending { RelativeDate.parse(it.publishedText, today)?.date ?: java.time.LocalDate.MIN }
                .take(SAMPLE)
            if (newest.size < MIN_PAIRS) continue
            val needed = minOf(newest.size, ENOUGH_PAIRS)
            val videos = ArrayList<PairVideo>()
            for (v in newest) {
                val date = source().episodeDetails(v.videoId, limits.requestTimeoutMs).publishedOn
                videos += PairVideo(v.videoId, v.title, date, v.durationSeconds)
                if (Pairing.pair(videos, feed, sameDayRule = false).size >= needed) return candidate.id
            }
        }
        return null
    }

    companion object {
        const val DATES_PER_PASS = 30
        private const val LOOKUP_DAYS = 30L
        private const val CANDIDATES = 5
        private const val SAMPLE = 10
        private const val ENOUGH_PAIRS = 5
        private const val MIN_PAIRS = 3
    }
}
