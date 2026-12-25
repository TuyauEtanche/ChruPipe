package com.chrupipe.podcast

import com.chrupipe.features.podcast.source.*
import com.chrupipe.services.youtube.*

/** Hand-built episode pages and sources for walker, refresher and route tests (synthetic, never from YouTube) */
object Eps {
    /** An 11-character video id for episode number [i] */
    fun id(i: Int) = "ep" + i.toString().padStart(9, '0')

    fun episode(i: Int, title: String = "Episode $i", id: String = id(i), index: Int = i) =
        ParsedEpisode(id, title, 60L + i, "https://i.ytimg.com/vi/$id/hqdefault.jpg", index)

    fun page(
        range: IntRange,
        next: String? = null,
        idOf: (Int) -> String = ::id,
        show: ParsedShow? = null,
        alert: Boolean = false,
        discarded: Int = 0,
        malformed: Boolean = false,
        targetId: String? = null,
        /** Source indexes in [range] that were Shorts: left out of the episodes, but counted as seen and kept in the indexes */
        shortIndexes: Set<Int> = emptySet(),
    ): ParsedEpisodePage {
        val episodes = range.filter { it !in shortIndexes }.map { episode(it, id = idOf(it)) }
        return ParsedEpisodePage(
            episodes = episodes, nextCursor = next, unavailableAlert = alert,
            rowsSeen = episodes.size + discarded + shortIndexes.size, discardedRows = discarded,
            indexes = range.toList(), rowsWithoutIndex = 0, malformed = malformed, targetId = targetId, show = show,
            shortsSkipped = shortIndexes.size,
        )
    }

    fun emptyPage(next: String? = null, first: Boolean = false, show: ParsedShow? = null) =
        ParsedEpisodePage(emptyList(), next, false, 0, 0, emptyList(), 0, false, null, show)

    val CRIME = ShowRef(SourceType.YT_PLAYLIST, Fixtures.CRIME_JUNKIE)

    fun header(ref: ShowRef = CRIME, title: String = "A show", count: Int? = null) =
        ParsedShow(ref, title, "Publisher", "", "About it", "https://i.ytimg.com/show.jpg", count, true)
}

/**
 * A show with [total] episodes served [pageSize] at a time, tokens "t1", "t2"...
 * [intercept] can replace any reply (call number counts from 1) or throw.
 */
class ListSource(
    var total: Int,
    private val pageSize: Int = 100,
    private val show: ParsedShow? = Eps.header(),
    private val intercept: (call: Int, cursor: String?) -> ParsedEpisodePage? = { _, _ -> null },
    private val delayMs: Long = 0,
) : PodcastSource {
    val calls = mutableListOf<String?>()
    val callTimes = mutableListOf<Long>()
    val timeouts = mutableListOf<Long>()

    override suspend fun search(query: String, cursor: String?) = ParsedSearchPage(emptyList(), null)
    override suspend fun resolve(target: PodcastUrlTarget): ParsedShow? = null

    override suspend fun episodePage(ref: ShowRef, cursor: String?, timeoutMs: Long): ParsedEpisodePage {
        calls += cursor
        callTimes += System.nanoTime() / 1_000_000
        timeouts += timeoutMs
        if (delayMs > 0) kotlinx.coroutines.delay(delayMs)
        intercept(calls.size, cursor)?.let { return it }
        return natural(cursor)
    }

    fun natural(cursor: String?): ParsedEpisodePage {
        val pageNo = if (cursor == null) 0 else cursor.removePrefix("t").toInt()
        val from = pageNo * pageSize
        val to = minOf(from + pageSize, total) - 1
        val next = if (to + 1 < total) "t${pageNo + 1}" else null
        return if (to < from) Eps.emptyPage() else Eps.page(from..to, next = next, show = if (cursor == null) show else null)
    }
}

fun httpError(status: Int, body: String? = null) = PodcastSourceException("YouTube answered $status", httpStatus = status, body = body)

/**
 * What the real transport does for every HTTP request: one turn at the shared gate (spacing, priority, and the
 * cooldown re-check right before sending). Lets fake sources take part in the pacing tests.
 */
class GatedSource(private val inner: PodcastSource, private val gate: RequestGate) : PodcastSource {
    /** Like the transport: a 429 starts the cooldown right here, once, and says so */
    private suspend fun <T> request(block: suspend () -> T): T = gate.turn {
        try {
            block().also { gate.noteOk() }
        } catch (e: PodcastSourceException) {
            if (e.httpStatus != 429) throw e
            gate.note429()
            throw PodcastSourceException(e.message ?: "429", e, httpStatus = 429, rateLimitNoted = true)
        }
    }
    override suspend fun search(query: String, cursor: String?) = request { inner.search(query, cursor) }
    override suspend fun resolve(target: PodcastUrlTarget) = request { inner.resolve(target) }
    override suspend fun episodePage(ref: ShowRef, cursor: String?, timeoutMs: Long) = request { inner.episodePage(ref, cursor, timeoutMs) }
}
