package com.chrupipe.features.podcast.repository

import com.chrupipe.features.podcast.PodcastEpisodesTable
import com.chrupipe.features.podcast.PodcastShowEpisodesTable
import com.chrupipe.features.podcast.PodcastShowsTable
import com.chrupipe.features.podcast.PodcastSubscriptionsTable
import com.chrupipe.features.podcast.PodcastEpisodeModel
import com.chrupipe.features.podcast.PodcastFollowedEpisode
import com.chrupipe.features.podcast.source.*
import com.chrupipe.services.youtube.*
import com.chrupipe.database.readTransaction
import org.jetbrains.exposed.sql.*
import org.jetbrains.exposed.sql.SqlExpressionBuilder.eq
import org.jetbrains.exposed.sql.SqlExpressionBuilder.greater
import org.jetbrains.exposed.sql.SqlExpressionBuilder.inList
import org.jetbrains.exposed.sql.SqlExpressionBuilder.isNotNull
import org.jetbrains.exposed.sql.SqlExpressionBuilder.less
import org.jetbrains.exposed.sql.SqlExpressionBuilder.notLike
import org.jetbrains.exposed.sql.SqlExpressionBuilder.isNull
import org.jetbrains.exposed.sql.SqlExpressionBuilder.plus
import org.jetbrains.exposed.sql.transactions.transaction
import java.time.Duration
import java.time.LocalDateTime
import java.util.Base64
import kotlin.random.Random

/**
 * The shared episode catalog: what a refresh writes and what an episode list reads.
 *
 * One refresh = one transaction ([applyOutcome]): episodes, memberships, the show's
 * metadata, its refresh state and its episode generation change together or not at all.
 */
object PodcastEpisodeRepository {

    /** A COMPLETE refresh hides an episode that stayed missing this many times... */
    const val MISS_THRESHOLD = 3
    /** ...and was last seen at least this long ago */
    val HIDE_AFTER: Duration = Duration.ofHours(24)
    /** A snapshot under half of at least this many visible episodes is suspicious */
    const val SHRINK_MIN_VISIBLE = 20
    private const val CHUNK = 400
    /** "New" episodes: how long after the server first saw them, how many of one show, how many in all */
    private const val NEW_DAYS = 7L
    private const val NEW_PER_SHOW = 10
    private const val NEW_MAX = 50
    /** Feed episode ids ([FEED_ID_PREFIX]); longer than a video id, so a video that starts alike isn't caught */
    private val FEED_IDS = LikePattern("rss\\_" + "_".repeat(8) + "%", '\\')

    data class Applied(
        /** What was actually applied (a COMPLETE can be downgraded to LIMITED by the shrink guard) */
        val kind: RefreshKind,
        val reason: String?,
        val generationBumped: Boolean,
        val newMemberships: Int,
    )

    private class Member(
        val id: Int,
        val videoId: String,
        val position: Int?,
        val missed: Int,
        val hidden: Boolean,
        val lastSeen: LocalDateTime?,
    )

    // ── Refresh results ──────────────────────────────────────

    /**
     * Stores one refresh's result. What is written depends on how far the result can be trusted:
     *
     *  - COMPLETE: the whole list. Positions are rewritten (0..n-1), episodes that were not
     *    seen are counted as missed (and hidden after [MISS_THRESHOLD] misses over [HIDE_AFTER]).
     *    Unless the shrink guard says the list got suspiciously short: then it is applied as LIMITED.
     *  - LIMITED: additive only. New episodes get NULL positions; nothing is repositioned,
     *    counted as missed or hidden.
     *  - PARTIAL: nothing, except on a show with no episodes yet, where the pages that were
     *    read are kept (additively, like LIMITED).
     *  - FAILED: nothing.
     * The show's refresh state is always updated, in the same transaction.
     */
    fun applyOutcome(
        showId: Int,
        result: WalkResult,
        now: LocalDateTime,
        intervalMs: Long,
        random: Random = Random.Default,
        /** When the global 429 cooldown ends (only used for a throttled result) */
        cooldownUntil: LocalDateTime? = null,
    ): Applied = transaction {
        val show = PodcastShowsTable.selectAll().where { PodcastShowsTable.id eq showId }.firstOrNull()
            ?: return@transaction Applied(result.kind, result.reason, false, 0)
        val members = membersOf(showId)
        var kind = result.kind
        var reason = result.reason

        val visible = members.count { !it.hidden }
        if (kind == RefreshKind.COMPLETE && visible >= SHRINK_MIN_VISIBLE && result.episodes.size * 2 < visible) {
            kind = RefreshKind.LIMITED
            reason = RefreshReason.SHRINK
        }

        var changed = false
        var added = 0
        val firstSyncPrefix = kind == RefreshKind.PARTIAL && members.isEmpty() && result.episodes.isNotEmpty()
        when {
            kind == RefreshKind.COMPLETE -> {
                upsertEpisodes(result.episodes, now)
                val (c, a) = applyFull(showId, result.episodes, members, now)
                changed = c; added = a
                updateShowMetadata(showId, result.show, now)
            }
            kind == RefreshKind.LIMITED || firstSyncPrefix -> {
                upsertEpisodes(result.episodes, now)
                val (c, a) = applyAdditive(showId, result.episodes, members, now)
                changed = c; added = a
                updateShowMetadata(showId, result.show, now)
            }
        }
        if (kind != RefreshKind.PARTIAL || firstSyncPrefix) recordPublished(showId, result.episodes, now.toLocalDate())
        // The list's direction is only worked out from a whole list; unknown keeps what was known
        if (kind == RefreshKind.COMPLETE) {
            val direction = detectDirection(showId)
            if (direction != null && direction != show[PodcastShowsTable.positionsNewestFirst]) {
                PodcastShowsTable.update({ PodcastShowsTable.id eq showId }) { it[positionsNewestFirst] = direction }
                changed = true   // the order people see changes with it: cursors from before are stale
            }
        }
        if (changed) {
            PodcastShowsTable.update({ PodcastShowsTable.id eq showId }) {
                it.update(episodeGeneration, episodeGeneration + 1)
            }
        }

        recordRefresh(showId, kind, reason, show[PodcastShowsTable.refreshFailures], result, now, intervalMs, random, cooldownUntil)
        Applied(kind, reason, changed, added)
    }

    /** The show's refresh state after an attempt; runs inside the caller's transaction */
    internal fun recordRefresh(
        showId: Int, kind: RefreshKind, reason: String?, failures: Int, result: WalkResult,
        now: LocalDateTime, intervalMs: Long, random: Random, cooldownUntil: LocalDateTime?,
    ) {
        PodcastShowsTable.update({ PodcastShowsTable.id eq showId }) {
            it[lastAttemptAt] = now
            when (kind) {
                RefreshKind.COMPLETE -> {
                    it[refreshStatus] = "complete"; it[lastRefreshedAt] = now
                    it[refreshFailures] = 0; it[refreshError] = null
                    it[nextRefreshAt] = now.plusNanos(intervalMs * 1_000_000)
                }
                RefreshKind.LIMITED -> {
                    it[refreshStatus] = "limited"
                    it[refreshFailures] = 0; it[refreshError] = reason
                    it[nextRefreshAt] = now.plusNanos(intervalMs * 1_000_000)
                }
                RefreshKind.PARTIAL, RefreshKind.FAILED -> {
                    it[refreshStatus] = if (kind == RefreshKind.PARTIAL) "partial" else "failed"
                    it[refreshError] = reason
                    if (result.throttled) {
                        // YouTube asked everyone to slow down: not this show's fault
                        val wait = Duration.between(now, cooldownUntil ?: now).toMillis().coerceAtLeast(0)
                        it[nextRefreshAt] = now.plusNanos((wait + (wait * 0.1 * random.nextDouble()).toLong()) * 1_000_000)
                    } else {
                        val next = RefreshPolicy.nextFailures(failures)
                        var delay = RefreshPolicy.backoffMs(intervalMs, next)
                        if (result.notFound) delay = maxOf(delay, RefreshPolicy.DAY_MS)
                        it[refreshFailures] = next
                        it[nextRefreshAt] = now.plusNanos(RefreshPolicy.withJitter(delay, random) * 1_000_000)
                    }
                }
            }
        }
    }

    /**
     * Approximate publish dates from the relative text ("2 days ago"). Written the first time an episode is seen with one,
     * then only replaced by a strictly finer value: "3 weeks ago" read later must not move a date that was read as "5 days ago".
     * Rows whose text can't be read stay null.
     */
    private fun recordPublished(showId: Int, episodes: List<ParsedEpisode>, today: java.time.LocalDate) {
        val parsed = episodes.mapNotNull { e -> RelativeDate.parse(e.publishedText, today)?.let { e.videoId to it } }
        for (chunk in parsed.chunked(CHUNK)) {
            val stored = PodcastShowEpisodesTable.selectAll()
                .where { (PodcastShowEpisodesTable.showId eq showId) and (PodcastShowEpisodesTable.videoId inList chunk.map { it.first }) }
                .associate { it[PodcastShowEpisodesTable.videoId] to it[PodcastShowEpisodesTable.publishedPrecision] }
            for ((videoId, approx) in chunk) {
                if (videoId !in stored || !RelativeDate.improves(stored[videoId], approx.precision)) continue
                PodcastShowEpisodesTable.update({
                    (PodcastShowEpisodesTable.showId eq showId) and (PodcastShowEpisodesTable.videoId eq videoId)
                }) {
                    it[publishedAt] = approx.date; it[publishedPrecision] = approx.precision.code
                }
            }
        }
    }

    /** Newest-first or oldest-first, from the stored dates of the positioned episodes (null: can't tell) */
    private fun detectDirection(showId: Int): Boolean? {
        val p = PodcastShowEpisodesTable
        val dates = p.selectAll().where { (p.showId eq showId) and p.position.isNotNull() }
            .orderBy(p.position to SortOrder.ASC).map { it[p.publishedAt] }
        return ListDirection.newestFirst(dates)
    }

    // ── Descriptions ─────────────────────────────────────────

    /**
     * The newest visible episodes of a show that have no description yet, at most [limit], in the same newest-first order
     * as [list] (unplaced episodes first, then by position in the list's own direction)
     */
    fun videosLackingDescription(showId: Int, limit: Int): List<String> = readTransaction {
        val listNewestFirst = PodcastShowsTable.selectAll().where { PodcastShowsTable.id eq showId }.firstOrNull()
            ?.get(PodcastShowsTable.positionsNewestFirst) == true
        val dir = if (listNewestFirst) SortOrder.ASC else SortOrder.DESC   // newest first
        val p = PodcastShowEpisodesTable
        p.join(PodcastEpisodesTable, JoinType.INNER, additionalConstraint = { p.videoId eq PodcastEpisodesTable.videoId })
            .select(p.videoId)
            .where { (p.showId eq showId) and (p.hidden eq false) and PodcastEpisodesTable.description.isNull() and (p.videoId notLike FEED_IDS) }
            .orderBy(p.position.isNull() to SortOrder.DESC, p.position to dir, p.id to dir)
            .limit(limit)
            .map { it[p.videoId] }
    }

    fun setDescription(videoId: String, text: String, now: LocalDateTime) = transaction {
        PodcastEpisodesTable.update({ PodcastEpisodesTable.videoId eq videoId }) {
            it[description] = text.take(InnerTubeParser.DESCRIPTION_MAX); it[updatedAt] = now
        }
    }

    // ── The show's own feed ──────────────────────────────────

    data class FeedState(val url: String?, val lookupAt: LocalDateTime?)

    fun feedState(showId: Int): FeedState? = readTransaction {
        PodcastShowsTable.selectAll().where { PodcastShowsTable.id eq showId }.firstOrNull()
            ?.let { FeedState(it[PodcastShowsTable.feedUrl], it[PodcastShowsTable.feedLookupAt]) }
    }

    /** Records a finished lookup. A lookup that found nothing keeps the address already known. */
    fun setFeedLookup(showId: Int, url: String?, now: LocalDateTime) = transaction {
        PodcastShowsTable.update({ PodcastShowsTable.id eq showId }) {
            if (url != null) it[feedUrl] = url
            it[feedLookupAt] = now
        }
    }

    /** The YouTube descriptions of the most recently added episodes of a show, at most [limit] */
    fun someDescriptions(showId: Int, limit: Int): List<String> = readTransaction {
        val p = PodcastShowEpisodesTable
        p.join(PodcastEpisodesTable, JoinType.INNER, additionalConstraint = { p.videoId eq PodcastEpisodesTable.videoId })
            .select(PodcastEpisodesTable.description)
            .where { (p.showId eq showId) and (p.hidden eq false) and PodcastEpisodesTable.description.isNotNull() }
            .orderBy(PodcastEpisodesTable.updatedAt to SortOrder.DESC, p.id to SortOrder.DESC)
            .limit(limit)
            .mapNotNull { it[PodcastEpisodesTable.description]?.takeIf(String::isNotEmpty) }
    }

    /** The visible episodes of a show that no feed item was matched to yet */
    fun episodesLackingFeedText(showId: Int): List<FeedCandidate> = readTransaction {
        val p = PodcastShowEpisodesTable
        p.join(PodcastEpisodesTable, JoinType.INNER, additionalConstraint = { p.videoId eq PodcastEpisodesTable.videoId })
            .select(p.videoId, PodcastEpisodesTable.title, p.publishedAt, p.publishedPrecision)
            .where { (p.showId eq showId) and (p.hidden eq false) and p.feedDescription.isNull() }
            .map { FeedCandidate(it[p.videoId], it[PodcastEpisodesTable.title], it[p.publishedAt], it[p.publishedPrecision]) }
    }

    fun setFeedTexts(showId: Int, texts: Map<String, String>) = transaction {
        val p = PodcastShowEpisodesTable
        for ((videoId, text) in texts) {
            p.update({ (p.showId eq showId) and (p.videoId eq videoId) }) { it[feedDescription] = text.take(FeedParser.MAX_TEXT) }
        }
    }

    private fun membersOf(showId: Int): List<Member> =
        PodcastShowEpisodesTable.selectAll().where { PodcastShowEpisodesTable.showId eq showId }.map {
            Member(
                it[PodcastShowEpisodesTable.id], it[PodcastShowEpisodesTable.videoId], it[PodcastShowEpisodesTable.position],
                it[PodcastShowEpisodesTable.missedRefreshes], it[PodcastShowEpisodesTable.hidden], it[PodcastShowEpisodesTable.lastSeenAt],
            )
        }

    /** Shared episode facts: new ones are added, known ones refreshed with what YouTube said this time */
    private fun upsertEpisodes(episodes: List<ParsedEpisode>, now: LocalDateTime) {
        for (chunk in episodes.chunked(CHUNK)) {
            val known = PodcastEpisodesTable.selectAll()
                .where { PodcastEpisodesTable.videoId inList chunk.map { it.videoId } }
                .associateBy { it[PodcastEpisodesTable.videoId] }
            for (e in chunk) {
                val row = known[e.videoId]
                if (row == null) {
                    PodcastEpisodesTable.insertIgnore {
                        it[videoId] = e.videoId; it[title] = e.title; it[durationSeconds] = e.durationSeconds
                        it[thumbnailUrl] = e.thumbnailUrl; it[createdAt] = now; it[updatedAt] = now
                    }
                    continue
                }
                val newDuration = e.durationSeconds ?: row[PodcastEpisodesTable.durationSeconds]
                val newThumb = e.thumbnailUrl.ifEmpty { row[PodcastEpisodesTable.thumbnailUrl] }
                if (row[PodcastEpisodesTable.title] != e.title || row[PodcastEpisodesTable.durationSeconds] != newDuration ||
                    row[PodcastEpisodesTable.thumbnailUrl] != newThumb) {
                    PodcastEpisodesTable.update({ PodcastEpisodesTable.id eq row[PodcastEpisodesTable.id] }) {
                        it[title] = e.title; it[durationSeconds] = newDuration; it[thumbnailUrl] = newThumb; it[updatedAt] = now
                    }
                }
            }
        }
    }

    /** Header fields: only what YouTube actually said; never the podcast flag or the identity */
    private fun updateShowMetadata(showId: Int, show: ParsedShow?, now: LocalDateTime) {
        if (show == null) return
        PodcastShowsTable.update({ PodcastShowsTable.id eq showId }) {
            if (show.title.isNotEmpty()) it[title] = show.title
            if (show.publisher.isNotEmpty()) it[publisher] = show.publisher
            if (show.publisherId.isNotEmpty()) it[publisherId] = show.publisherId
            if (show.description.isNotEmpty()) it[description] = show.description
            if (show.thumbnailUrl.isNotEmpty()) it[thumbnailUrl] = show.thumbnailUrl
            // Informational only: never used to judge completeness
            if (show.episodeCount != null) it[episodeCount] = show.episodeCount
            it[updatedAt] = now
        }
    }

    /** @return (list changed, memberships added) */
    private fun applyFull(showId: Int, episodes: List<ParsedEpisode>, members: List<Member>, now: LocalDateTime): Pair<Boolean, Int> {
        val byVideo = members.associateBy { it.videoId }
        var changed = false
        var added = 0
        val unchangedSeen = ArrayList<String>()
        // New rows are inserted in snapshot order, so ids follow source order
        episodes.forEachIndexed { index, e ->
            val m = byVideo[e.videoId]
            when {
                m == null -> {
                    PodcastShowEpisodesTable.insert {
                        it[this.showId] = showId; it[videoId] = e.videoId; it[position] = index
                        it[lastSeenAt] = now; it[missedRefreshes] = 0; it[hidden] = false; it[firstSeenAt] = now
                    }
                    changed = true; added++
                }
                m.position != index || m.hidden -> {
                    PodcastShowEpisodesTable.update({ PodcastShowEpisodesTable.id eq m.id }) {
                        it[position] = index; it[hidden] = false; it[missedRefreshes] = 0; it[lastSeenAt] = now
                    }
                    changed = true
                }
                else -> unchangedSeen += e.videoId
            }
        }
        markSeen(showId, unchangedSeen, now)

        // Not seen in a complete, trustworthy list: counted, unplaced, and eventually hidden
        val seen = episodes.mapTo(HashSet()) { it.videoId }
        for (m in members) {
            if (m.videoId in seen) continue
            val missed = m.missed + 1
            val hide = !m.hidden && missed >= MISS_THRESHOLD && m.lastSeen != null && !m.lastSeen.isAfter(now.minus(HIDE_AFTER))
            PodcastShowEpisodesTable.update({ PodcastShowEpisodesTable.id eq m.id }) {
                it[missedRefreshes] = missed; it[position] = null
                if (hide) it[hidden] = true
            }
            if (m.position != null || hide) changed = true
        }
        return changed to added
    }

    /**
     * Additive: new episodes at the end of the unplaced group (NULL position, oldest row first);
     * episodes seen again get their last-seen time and miss count reset (and come back if they
     * were hidden). Positions never change and nothing is counted as missed.
     */
    private fun applyAdditive(showId: Int, episodes: List<ParsedEpisode>, members: List<Member>, now: LocalDateTime): Pair<Boolean, Int> {
        val byVideo = members.associateBy { it.videoId }
        var changed = false
        var added = 0
        val seenAgain = ArrayList<String>()
        for (e in episodes) {
            val m = byVideo[e.videoId]
            if (m == null) {
                PodcastShowEpisodesTable.insert {
                    it[this.showId] = showId; it[videoId] = e.videoId; it[position] = null
                    it[lastSeenAt] = now; it[missedRefreshes] = 0; it[hidden] = false; it[firstSeenAt] = now
                }
                changed = true; added++
            } else {
                seenAgain += e.videoId
                if (m.hidden) changed = true
            }
        }
        markSeen(showId, seenAgain, now)
        return changed to added
    }

    /** Seen again: last-seen time now, no misses, not hidden. Never touches the position. */
    private fun markSeen(showId: Int, videoIds: List<String>, now: LocalDateTime) {
        for (chunk in videoIds.chunked(CHUNK)) {
            PodcastShowEpisodesTable.update({
                (PodcastShowEpisodesTable.showId eq showId) and (PodcastShowEpisodesTable.videoId inList chunk)
            }) {
                it[lastSeenAt] = now; it[missedRefreshes] = 0; it[hidden] = false
            }
        }
    }

    // ── Refresh state ────────────────────────────────────────

    data class RefreshState(
        val status: String,
        val lastRefreshedAt: LocalDateTime?,
        val lastAttemptAt: LocalDateTime?,
        val nextRefreshAt: LocalDateTime?,
        val error: String?,
        val failures: Int,
        val generation: Int,
    )

    fun refreshState(showId: Int): RefreshState? = readTransaction {
        PodcastShowsTable.selectAll().where { PodcastShowsTable.id eq showId }.firstOrNull()?.let(::toState)
    }

    private fun toState(row: ResultRow) = RefreshState(
        row[PodcastShowsTable.refreshStatus], row[PodcastShowsTable.lastRefreshedAt], row[PodcastShowsTable.lastAttemptAt],
        row[PodcastShowsTable.nextRefreshAt], row[PodcastShowsTable.refreshError], row[PodcastShowsTable.refreshFailures],
        row[PodcastShowsTable.episodeGeneration],
    )

    /** Shows somebody follows whose refresh is due (never tried first, then the longest overdue) */
    fun dueShows(now: LocalDateTime, limit: Int): List<Int> = readTransaction {
        PodcastShowsTable.selectAll()
            .where {
                (PodcastShowsTable.sourceType inList listOf(SourceType.YT_PLAYLIST, SourceType.PODCAST_FEED)) and
                    (PodcastShowsTable.nextRefreshAt.isNull() or (PodcastShowsTable.nextRefreshAt lessEq now)) and
                    exists(PodcastSubscriptionsTable.selectAll().where { PodcastSubscriptionsTable.showId eq PodcastShowsTable.id })
            }
            .orderBy(PodcastShowsTable.nextRefreshAt to SortOrder.ASC, PodcastShowsTable.id to SortOrder.ASC)
            .limit(limit)
            .map { it[PodcastShowsTable.id] }
    }

    /** Remember that a refresh was asked for: it stays due across a restart or a full queue */
    fun markDue(showId: Int, now: LocalDateTime) = transaction {
        PodcastShowsTable.update({
            (PodcastShowsTable.id eq showId) and (PodcastShowsTable.nextRefreshAt.isNotNull()) and (PodcastShowsTable.nextRefreshAt greater now)
        }) { it[nextRefreshAt] = now }
    }

    fun hasSubscribers(showId: Int): Boolean = readTransaction {
        !PodcastSubscriptionsTable.selectAll().where { PodcastSubscriptionsTable.showId eq showId }.limit(1).empty()
    }

    // ── Episode lists ────────────────────────────────────────

    sealed interface Page {
        data class Ok(val generation: Int, val episodes: List<PodcastEpisodeModel>, val nextCursor: String?) : Page
        /** The list changed since this cursor was issued: start again */
        data class Stale(val generation: Int) : Page
        data object BadCursor : Page
        data object NoShow : Page
    }

    private class Cursor(val showId: Int, val all: Boolean, val feed: Boolean, val generation: Int, val newest: Boolean, val position: Int?, val id: Int)

    private fun encode(c: Cursor): String {
        val raw = "v2|${c.showId}|${(if (c.all) 1 else 0) + (if (c.feed) 2 else 0)}|${c.generation}|${if (c.newest) "n" else "o"}|${c.position?.toString() ?: "n"}|${c.id}"
        return Base64.getUrlEncoder().withoutPadding().encodeToString(raw.toByteArray(Charsets.UTF_8))
    }

    private fun rawParts(text: String): List<String>? = runCatching {
        if (text.length > 200) return null
        String(Base64.getUrlDecoder().decode(text), Charsets.UTF_8).split('|')
    }.getOrNull()

    /** A cursor from before the order existed: its position means something else now */
    private fun isV1(text: String): Boolean = rawParts(text)?.let { it.size == 6 && it[0] == "v1" } == true

    private fun decode(text: String): Cursor? = runCatching {
        val parts = rawParts(text) ?: return null
        if (parts.size != 7 || parts[0] != "v2") return null
        val flags = parts[2].toInt().takeIf { it in 0..3 } ?: return null
        val newest = when (parts[4]) { "n" -> true; "o" -> false; else -> return null }
        Cursor(parts[1].toInt(), flags % 2 == 1, flags >= 2, parts[3].toInt(), newest, if (parts[5] == "n") null else parts[5].toInt(), parts[6].toInt())
    }.getOrNull()

    /**
     * One page of a show's episodes, newest first (or oldest first with [newestFirst] false), in a fixed order.
     * Positions follow YouTube's list, which runs newest first for some shows and oldest first for others
     * (`positions_newest_first`, unknown = oldest first). Unplaced episodes (NULL position) are new: first when newest
     * comes first, last otherwise. The oldest-first order is exactly the reverse of the newest-first one, rows tied on
     * position are ordered by row id in the same direction as the position. The generation and the page are read
     * together, so a cursor from before a change is reported as stale instead of skipping or repeating rows; so is a
     * cursor from before sorting existed (v1).
     */
    fun list(
        showId: Int, includeAll: Boolean, limit: Int, cursor: String?, newestFirst: Boolean = true,
        /** Also the episodes with a feed id ("rss_…"), which only an app that knows about publisher audio can play */
        withFeed: Boolean = false,
    ): Page = readTransaction {
        val showRow = PodcastShowsTable.selectAll().where { PodcastShowsTable.id eq showId }.firstOrNull()
            ?: return@readTransaction Page.NoShow
        val generation = showRow[PodcastShowsTable.episodeGeneration]
        val after = if (cursor == null) null else {
            if (isV1(cursor)) return@readTransaction Page.Stale(generation)
            val c = decode(cursor)
            if (c == null || c.showId != showId || c.all != includeAll || c.feed != withFeed || c.newest != newestFirst) return@readTransaction Page.BadCursor
            if (c.generation != generation) return@readTransaction Page.Stale(generation)
            c
        }

        val listNewestFirst = showRow[PodcastShowsTable.positionsNewestFirst] == true
        // Position (and row id) run upwards when the page order and the list's own order agree
        val ascending = newestFirst == listNewestFirst
        val nullsFirst = newestFirst
        val dir = if (ascending) SortOrder.ASC else SortOrder.DESC

        val p = PodcastShowEpisodesTable
        var where: Op<Boolean> = p.showId eq showId
        if (!includeAll) where = where and (p.hidden eq false)
        if (!withFeed) where = where and (p.videoId notLike FEED_IDS)
        if (after != null) {
            fun nullsAfter(): Op<Boolean> = p.position.isNull() and (if (ascending) p.id greater after.id else p.id less after.id)
            fun placedAfter(pos: Int): Op<Boolean> = p.position.isNotNull() and (
                if (ascending) (p.position greater pos) or ((p.position eq pos) and (p.id greater after.id))
                else (p.position less pos) or ((p.position eq pos) and (p.id less after.id))
            )
            where = where and if (after.position == null) {
                if (nullsFirst) nullsAfter() or p.position.isNotNull() else nullsAfter()
            } else {
                if (nullsFirst) placedAfter(after.position) else placedAfter(after.position) or p.position.isNull()
            }
        }
        val rows = p.join(PodcastEpisodesTable, JoinType.INNER, additionalConstraint = { p.videoId eq PodcastEpisodesTable.videoId })
            .selectAll().where { where }
            .orderBy(p.position.isNull() to (if (nullsFirst) SortOrder.DESC else SortOrder.ASC), p.position to dir, p.id to dir)
            .limit(limit + 1)
            .toList()
        val page = rows.take(limit)
        val next = if (rows.size > limit) page.last().let {
            encode(Cursor(showId, includeAll, withFeed, generation, newestFirst, it[p.position], it[p.id]))
        } else null
        Page.Ok(generation, page.map { model(it, includeAll) }, next)
    }

    private fun model(it: ResultRow, includeAll: Boolean): PodcastEpisodeModel {
        val p = PodcastShowEpisodesTable
        return PodcastEpisodeModel(
            videoId = it[p.videoId], title = it[PodcastEpisodesTable.title],
            durationSeconds = it[PodcastEpisodesTable.durationSeconds],
            thumbnailUrl = it[PodcastEpisodesTable.thumbnailUrl], position = it[p.position],
            status = if (includeAll) (if (it[p.hidden]) "missing" else "listed") else null,
            firstSeenAt = it[p.firstSeenAt]?.toString(),
            publishedAt = it[p.publishedAt]?.toString(), publishedPrecision = it[p.publishedPrecision],
            description = it[PodcastEpisodesTable.description],
            feedDescription = it[p.feedDescription],
            youtubeId = youtubeIdOf(it[p.videoId], it[PodcastEpisodesTable.youtubeVideoId]),
            audioSource = audioSourceOf(it[p.videoId], it[PodcastEpisodesTable.youtubeVideoId]),
        )
    }

    /** The memberships of the shows this profile follows */
    private fun followedMemberships(userId: Int): Join = PodcastShowEpisodesTable.join(
        PodcastSubscriptionsTable, JoinType.INNER,
        additionalConstraint = {
            (PodcastShowEpisodesTable.showId eq PodcastSubscriptionsTable.showId) and (PodcastSubscriptionsTable.userId eq userId)
        },
    )

    /** [followedMemberships] with the shared episode facts, which [model] reads */
    private fun followedEpisodes(userId: Int): Join = followedMemberships(userId).join(
        PodcastEpisodesTable, JoinType.INNER,
        additionalConstraint = { PodcastShowEpisodesTable.videoId eq PodcastEpisodesTable.videoId },
    )

    /** One episode of a show this profile follows, as the list gives it; null otherwise, whether it exists or not */
    fun followed(userId: Int, episodeId: String): PodcastEpisodeModel? =
        followedByIds(userId, listOf(episodeId)).firstOrNull()?.episode

    /**
     * The episodes among [episodeIds] that are in shows this profile follows, in the order asked; the others are
     * left out, whether they exist or not.
     */
    fun followedByIds(userId: Int, episodeIds: List<String>): List<PodcastFollowedEpisode> = readTransaction {
        val p = PodcastShowEpisodesTable
        val best = followedEpisodes(userId)
            .selectAll().where { p.videoId inList episodeIds }
            // A show that still lists it, and among those the one whose feed text is known
            .orderBy(p.hidden to SortOrder.ASC, p.feedDescription.isNull() to SortOrder.ASC, p.id to SortOrder.ASC)
            .toList()
            .distinctBy { it[p.videoId] }
            .associateBy { it[p.videoId] }
        episodeIds.mapNotNull { id -> best[id]?.let { PodcastFollowedEpisode(it[p.showId], model(it, includeAll = false)) } }
    }

    /**
     * What the followed shows published lately, newest first: first seen after this profile followed and within
     * [NEW_DAYS] days, with a publish date (when known) at most a day older than that. The same limits as
     * `isNewEpisode` in the frontend's podcastEpisodes.ts. Whether it was played is not decided here: progress on
     * the device is newer than the server's.
     */
    fun newFor(userId: Int, now: LocalDateTime): List<PodcastFollowedEpisode> = readTransaction {
        val p = PodcastShowEpisodesTable
        val since = now.minusDays(NEW_DAYS)
        val oldest = now.toLocalDate().minusDays(NEW_DAYS + 1)
        val perShow = HashMap<Int, Int>()
        // Only what is needed to choose: a show that just switched to its feed has hundreds of rows with descriptions
        val kept = followedMemberships(userId)
            .select(p.id, p.showId, p.videoId, p.firstSeenAt, p.publishedAt, PodcastSubscriptionsTable.subscribedAt)
            .where { (p.hidden eq false) and (p.firstSeenAt greaterEq since) }
            .toList()
            .filter { row ->
                val seen = row[p.firstSeenAt]
                val published = row[p.publishedAt]
                seen != null && seen.isAfter(row[PodcastSubscriptionsTable.subscribedAt]) &&
                    (published == null || !published.isBefore(oldest))
            }
            .sortedWith(
                compareByDescending<ResultRow> { it[p.firstSeenAt] }
                    .thenByDescending { it[p.publishedAt] }
                    .thenBy { it[p.id] },
            )
            .distinctBy { it[p.videoId] }
            .filter { perShow.merge(it[p.showId], 1, Int::plus)!! <= NEW_PER_SHOW }
            .take(NEW_MAX)
            .map { it[p.id] }
        if (kept.isEmpty()) return@readTransaction emptyList()
        val full = followedEpisodes(userId).selectAll().where { p.id inList kept }.associateBy { it[p.id] }
        kept.mapNotNull { id -> full[id]?.let { PodcastFollowedEpisode(it[p.showId], model(it, includeAll = false)) } }
    }
}
