package com.chrupipe.features.podcast.source

import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withTimeout
import com.chrupipe.services.youtube.RequestGate
import com.chrupipe.services.youtube.YouTubeCooldownException
import com.chrupipe.services.youtube.YouTubeGateBusyException

/** How trustworthy a finished walk is. Only COMPLETE may change what counts as missing. */
enum class RefreshKind {
    /** Reached the end with every integrity check passing and a stable head: a whole, trustworthy list */
    COMPLETE,
    /** Reached the end (or a cap) with integrity intact, but the list may be incomplete or odd: additive only */
    LIMITED,
    /** Stopped early: only the validated pages before the stop exist */
    PARTIAL,
    /** Nothing usable was read */
    FAILED,
}

/** Short codes stored in `refresh_error` */
object RefreshReason {
    const val BUSY = "busy"
    const val TRUNCATED = "truncated"
    const val ALERT = "alert"
    const val DISCARDED = "discarded"
    const val DUPLICATES = "duplicates"
    const val SHRINK = "shrink"
    const val NOT_FOUND = "not_found"
    const val THROTTLED = "throttled"
    const val UPSTREAM = "upstream"
    const val FORBIDDEN = "forbidden"
    const val TIMEOUT = "timeout"
    const val OVERSIZED = "oversized"
    const val MALFORMED = "malformed"
    const val EMPTY = "empty"
    const val EMPTY_PAGE = "empty_page"
    const val INDEX_MISSING = "index_missing"
    const val INDEX_GAP = "index_gap"
    const val RESTARTED = "restarted"
    const val REPEATED_PAGE = "repeated_page"
    const val CURSOR_LOOP = "cursor_loop"
    const val CURSOR_REJECTED = "cursor_rejected"
    const val RECHECK_FAILED = "recheck_failed"
    const val UNSTABLE = "unstable"
    const val UNSUPPORTED = "unsupported_source"
    const val INTERNAL = "internal"
}

data class WalkLimits(
    val maxPages: Int = 50,
    val maxEpisodes: Int = 5_000,
    /** The whole refresh: rate-gate waits, the retry delay, the head recheck and a second walk all count */
    val budgetMs: Long = 120_000,
    val retryDelayMs: Long = 5_000,
    val requestTimeoutMs: Long = PodcastSource.DEFAULT_REQUEST_TIMEOUT_MS,
    /** How many leading episodes the head recheck compares */
    val headCheck: Int = 10,
)

data class WalkResult(
    val kind: RefreshKind,
    val reason: String?,
    /** Unique episodes in source order. For PARTIAL: the validated pages before the stop. */
    val episodes: List<ParsedEpisode>,
    /** The show header from the first page, when it could be read */
    val show: ParsedShow?,
    /** YouTube answered 429 (a global cooldown has been started) */
    val throttled: Boolean = false,
    /** YouTube said the show doesn't exist (first page only) */
    val notFound: Boolean = false,
    val pages: Int = 0,
    val duplicates: Int = 0,
    val discardedRows: Int = 0,
    val unavailableAlert: Boolean = false,
    val truncated: Boolean = false,
)

/**
 * Reads a show's whole episode list page by page and decides how far to trust it.
 * Pure orchestration: the network is [source], the pacing is [gate], nothing is stored here.
 *
 * What it will not believe (each stops the walk, never counts as an end of the list):
 *  - a malformed page, or a continuation item with no readable token
 *  - an empty page, or a page whose rows have no source index
 *  - a page that doesn't continue where the last one ended (YouTube answers a damaged
 *    token with 200 and the START of the list, so a 200 is not progress)
 *  - a page that mostly repeats rows already seen, or a token already used
 *  - continuation HTTP 400/404 (not "the show is gone": the 400 body is identical to a bad playlist id's)
 */
class EpisodeWalker(
    private val source: PodcastSource,
    private val gate: RequestGate,
    private val limits: WalkLimits = WalkLimits(),
    private val nowMs: () -> Long = { System.nanoTime() / 1_000_000 },
) {
    private class State {
        val rows = ArrayList<ParsedEpisode>()
        val seen = HashSet<String>()
        val usedTokens = HashSet<String>()
        var pages = 0
        var expectedIndex = 0
        var duplicates = 0
        var discarded = 0
        var alert = false
        var truncated = false
        var show: ParsedShow? = null
        var head: List<String> = emptyList()
    }

    private sealed interface End {
        data object Done : End
        data class Stopped(
            val reason: String,
            val throttled: Boolean = false,
            val notFound: Boolean = false,
            /** Worth one more whole walk: the source may have moved or a token may have expired */
            val restartable: Boolean = false,
        ) : End
    }

    private class Retry(val reason: String)

    suspend fun walk(ref: ShowRef): WalkResult {
        if (ref.sourceType != SourceType.YT_PLAYLIST) {
            return WalkResult(RefreshKind.FAILED, RefreshReason.UNSUPPORTED, emptyList(), null)
        }
        val start = nowMs()
        var attempt = 1
        while (true) {
            val state = State()
            val attemptStart = nowMs()
            val end = runAttempt(ref, state, start)
            val attemptMs = nowMs() - attemptStart
            if (end is End.Stopped && end.restartable && attempt == 1) {
                // One more whole walk, only if it can fit in what is left of the budget
                val remaining = limits.budgetMs - (nowMs() - start)
                if (remaining < attemptMs) return result(state, End.Stopped(RefreshReason.UNSTABLE))
                attempt++
                continue
            }
            return result(state, end)
        }
    }

    private suspend fun runAttempt(ref: ShowRef, st: State, start: Long): End {
        val remaining = limits.budgetMs - (nowMs() - start)
        if (remaining <= 0) return End.Stopped(RefreshReason.TIMEOUT)
        return try {
            withTimeout(remaining) {
                val end = walkPages(ref, st)
                if (end is End.Done && recheckEligible(st)) recheckHead(ref, st) else end
            }
        } catch (e: TimeoutCancellationException) {
            currentCoroutineContext().ensureActive()   // the caller being cancelled keeps propagating
            End.Stopped(RefreshReason.TIMEOUT)
        }
    }

    private fun recheckEligible(st: State) =
        !st.truncated && !st.alert && st.discarded == 0 && st.duplicates == 0

    private fun result(st: State, end: End): WalkResult {
        val common = { kind: RefreshKind, reason: String? ->
            WalkResult(
                kind, reason, st.rows.toList(), st.show,
                pages = st.pages, duplicates = st.duplicates, discardedRows = st.discarded,
                unavailableAlert = st.alert, truncated = st.truncated,
            )
        }
        return when (end) {
            End.Done -> when {
                st.truncated -> common(RefreshKind.LIMITED, RefreshReason.TRUNCATED)
                st.alert -> common(RefreshKind.LIMITED, RefreshReason.ALERT)
                st.discarded > 0 -> common(RefreshKind.LIMITED, RefreshReason.DISCARDED)
                st.duplicates > 0 -> common(RefreshKind.LIMITED, RefreshReason.DUPLICATES)
                else -> common(RefreshKind.COMPLETE, null)
            }
            is End.Stopped -> {
                val kind = if (st.pages == 0 && end.reason != RefreshReason.EMPTY) RefreshKind.FAILED else RefreshKind.PARTIAL
                common(kind, end.reason).copy(throttled = end.throttled, notFound = end.notFound)
            }
        }
    }

    /** Follows the list to its end, a cap, or a stop. A walk that ends exactly at a cap is not truncated. */
    private suspend fun walkPages(ref: ShowRef, st: State): End {
        var cursor: String? = null
        while (true) {
            val first = st.pages == 0
            if (cursor != null) st.usedTokens += cursor
            val fetched = fetch(ref, cursor, first)
            val page = fetched.first ?: return fetched.second!!
            validate(st, page, first)?.let { return it }

            for (e in page.episodes) if (st.seen.add(e.videoId)) st.rows += e else st.duplicates++
            st.pages++
            st.expectedIndex = page.indexes.last() + 1
            st.discarded += page.discardedRows
            if (page.unavailableAlert) st.alert = true
            if (first) {
                st.show = page.show
                st.head = page.episodes.take(limits.headCheck).map { it.videoId }
            }

            if (st.rows.size > limits.maxEpisodes) {
                while (st.rows.size > limits.maxEpisodes) st.rows.removeAt(st.rows.lastIndex)
                st.truncated = true
                return End.Done
            }
            val next = page.nextCursor ?: return End.Done
            if (st.rows.size >= limits.maxEpisodes || st.pages >= limits.maxPages) {
                st.truncated = true
                return End.Done
            }
            cursor = next
        }
    }

    /** A page's integrity against what came before; null when it is acceptable */
    private fun validate(st: State, page: ParsedEpisodePage, first: Boolean): End.Stopped? {
        if (page.malformed) return End.Stopped(RefreshReason.MALFORMED)
        if (page.rowsWithoutIndex > 0) return End.Stopped(RefreshReason.INDEX_MISSING)
        if (page.episodes.isEmpty()) {
            if (page.rowsSeen > page.shortsSkipped) return End.Stopped(RefreshReason.MALFORMED)   // rows, but none usable
            // Only Shorts on a later page is fine (the list goes on). A first page of nothing but Shorts is treated as
            // empty, so a mistaken Shorts check can never wipe a show's stored episodes.
            if (first || page.shortsSkipped == 0) return End.Stopped(if (first) RefreshReason.EMPTY else RefreshReason.EMPTY_PAGE)
        }
        val ix = page.indexes
        for (j in 1 until ix.size) if (ix[j] != ix[j - 1] + 1) return End.Stopped(RefreshReason.INDEX_GAP)
        if (first) {
            if (ix.first() != 0) return End.Stopped(RefreshReason.INDEX_GAP)
        } else {
            if (ix.first() < st.expectedIndex) return End.Stopped(RefreshReason.RESTARTED, restartable = true)
            if (ix.first() > st.expectedIndex) return End.Stopped(RefreshReason.INDEX_GAP)
            val repeated = page.episodes.count { it.videoId in st.seen }
            if (repeated * 2 > page.episodes.size) return End.Stopped(RefreshReason.REPEATED_PAGE, restartable = true)
        }
        page.nextCursor?.let { if (it in st.usedTokens) return End.Stopped(RefreshReason.CURSOR_LOOP) }
        return null
    }

    /** After a walk that looks whole: the start of the list must still be what the walk saw first */
    private suspend fun recheckHead(ref: ShowRef, st: State): End {
        val fetched = fetch(ref, null, first = false, recheck = true)
        val page = fetched.first ?: return fetched.second!!
        if (page.malformed || page.episodes.isEmpty()) return End.Stopped(RefreshReason.RECHECK_FAILED)
        val head = page.episodes.take(limits.headCheck).map { it.videoId }
        return if (head == st.head) End.Done else End.Stopped(RefreshReason.UNSTABLE, restartable = true)
    }

    /** A page, or the reason there isn't one. One retry, after a pause, for a 5xx or network failure. */
    private suspend fun fetch(
        ref: ShowRef,
        cursor: String?,
        first: Boolean,
        recheck: Boolean = false,
    ): Pair<ParsedEpisodePage?, End.Stopped?> {
        var retried = false
        while (true) {
            try {
                // No turn is taken here: the transport takes one per HTTP request (spacing, priority, and the cooldown
                // re-check right before sending). This earlier check just stops a walk whose show would only be refused.
                if (gate.cooldownRemainingMs() > 0) return null to End.Stopped(RefreshReason.THROTTLED, throttled = true)
                val page = source.episodePage(ref, cursor, limits.requestTimeoutMs)
                gate.noteOk()
                return page to null
            } catch (e: YouTubeCooldownException) {
                return null to End.Stopped(RefreshReason.THROTTLED, throttled = true)
            } catch (e: YouTubeGateBusyException) {
                return null to End.Stopped(RefreshReason.BUSY)
            } catch (e: PodcastSourceException) {
                val status = e.httpStatus
                if (status == 429) {
                    // The transport that received the 429 has started the cooldown; nothing above it does
                    return null to End.Stopped(RefreshReason.THROTTLED, throttled = true)
                }
                if (e.tooLarge) return null to End.Stopped(RefreshReason.OVERSIZED)
                if (recheck) {
                    if (!transient(e) || retried) return null to End.Stopped(RefreshReason.RECHECK_FAILED)
                } else if (first) {
                    if (status == 404 || (status == 400 && InnerTubeParser.errorStatus(e.body) == "INVALID_ARGUMENT")) {
                        return null to End.Stopped(RefreshReason.NOT_FOUND, notFound = true)
                    }
                } else if (status == 400 || status == 404) {
                    // Never "the show is gone": the same 400 body answers a damaged token and a bad id
                    return null to End.Stopped(RefreshReason.CURSOR_REJECTED, restartable = true)
                }
                if (!transient(e)) {
                    return null to End.Stopped(if (status == 403) RefreshReason.FORBIDDEN else RefreshReason.UPSTREAM)
                }
                if (retried) {
                    return null to End.Stopped(if (e.timedOut) RefreshReason.TIMEOUT else RefreshReason.UPSTREAM)
                }
                retried = true
                delay(limits.retryDelayMs)
            }
        }
    }

    private fun transient(e: PodcastSourceException) =
        e.httpStatus == null || e.httpStatus >= 500
}
