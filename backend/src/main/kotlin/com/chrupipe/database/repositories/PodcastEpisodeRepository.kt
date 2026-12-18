package com.chrupipe.database.repositories

import com.chrupipe.database.tables.PodcastEpisodesTable
import com.chrupipe.database.tables.PodcastShowEpisodesTable
import com.chrupipe.database.tables.PodcastShowsTable
import com.chrupipe.database.tables.PodcastSubscriptionsTable
import com.chrupipe.models.PodcastEpisodeModel
import com.chrupipe.services.podcast.*
import org.jetbrains.exposed.sql.*
import org.jetbrains.exposed.sql.SqlExpressionBuilder.eq
import org.jetbrains.exposed.sql.SqlExpressionBuilder.greater
import org.jetbrains.exposed.sql.SqlExpressionBuilder.inList
import org.jetbrains.exposed.sql.SqlExpressionBuilder.isNotNull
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
        if (changed) {
            PodcastShowsTable.update({ PodcastShowsTable.id eq showId }) {
                it.update(episodeGeneration, episodeGeneration + 1)
            }
        }

        // Refresh state
        val failures = show[PodcastShowsTable.refreshFailures]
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
        Applied(kind, reason, changed, added)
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

    fun refreshState(showId: Int): RefreshState? = transaction {
        PodcastShowsTable.selectAll().where { PodcastShowsTable.id eq showId }.firstOrNull()?.let(::toState)
    }

    private fun toState(row: ResultRow) = RefreshState(
        row[PodcastShowsTable.refreshStatus], row[PodcastShowsTable.lastRefreshedAt], row[PodcastShowsTable.lastAttemptAt],
        row[PodcastShowsTable.nextRefreshAt], row[PodcastShowsTable.refreshError], row[PodcastShowsTable.refreshFailures],
        row[PodcastShowsTable.episodeGeneration],
    )

    /** Shows somebody follows whose refresh is due (never tried first, then the longest overdue) */
    fun dueShows(now: LocalDateTime, limit: Int): List<Int> = transaction {
        PodcastShowsTable.selectAll()
            .where {
                (PodcastShowsTable.sourceType eq SourceType.YT_PLAYLIST) and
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

    fun hasSubscribers(showId: Int): Boolean = transaction {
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

    private class Cursor(val showId: Int, val all: Boolean, val generation: Int, val position: Int?, val id: Int)

    private fun encode(c: Cursor): String {
        val raw = "v1|${c.showId}|${if (c.all) 1 else 0}|${c.generation}|${c.position?.toString() ?: "n"}|${c.id}"
        return Base64.getUrlEncoder().withoutPadding().encodeToString(raw.toByteArray(Charsets.UTF_8))
    }

    private fun decode(text: String): Cursor? = runCatching {
        if (text.length > 200) return null
        val parts = String(Base64.getUrlDecoder().decode(text), Charsets.UTF_8).split('|')
        if (parts.size != 6 || parts[0] != "v1") return null
        val all = when (parts[2]) { "1" -> true; "0" -> false; else -> return null }
        Cursor(parts[1].toInt(), all, parts[3].toInt(), if (parts[4] == "n") null else parts[4].toInt(), parts[5].toInt())
    }.getOrNull()

    /**
     * One page of a show's episodes, in a fixed order: placed episodes by position, then
     * unplaced ones by the order their rows were added (the row id, which follows the source
     * order of the refresh that added them). The generation and the page are read together,
     * so a cursor from before a change is reported as stale instead of skipping or repeating rows.
     */
    fun list(showId: Int, includeAll: Boolean, limit: Int, cursor: String?): Page = transaction {
        val generation = PodcastShowsTable.selectAll().where { PodcastShowsTable.id eq showId }
            .firstOrNull()?.get(PodcastShowsTable.episodeGeneration) ?: return@transaction Page.NoShow
        val after = if (cursor == null) null else {
            val c = decode(cursor)
            if (c == null || c.showId != showId || c.all != includeAll) return@transaction Page.BadCursor
            if (c.generation != generation) return@transaction Page.Stale(generation)
            c
        }

        val p = PodcastShowEpisodesTable
        var where: Op<Boolean> = p.showId eq showId
        if (!includeAll) where = where and (p.hidden eq false)
        if (after != null) {
            where = where and if (after.position != null) {
                p.position.isNull() or (p.position greater after.position) or ((p.position eq after.position) and (p.id greater after.id))
            } else {
                p.position.isNull() and (p.id greater after.id)
            }
        }
        val rows = p.join(PodcastEpisodesTable, JoinType.INNER, additionalConstraint = { p.videoId eq PodcastEpisodesTable.videoId })
            .selectAll().where { where }
            .orderBy(p.position.isNull() to SortOrder.ASC, p.position to SortOrder.ASC, p.id to SortOrder.ASC)
            .limit(limit + 1)
            .toList()
        val page = rows.take(limit)
        val next = if (rows.size > limit) page.last().let {
            encode(Cursor(showId, includeAll, generation, it[p.position], it[p.id]))
        } else null
        Page.Ok(
            generation,
            page.map {
                PodcastEpisodeModel(
                    videoId = it[p.videoId], title = it[PodcastEpisodesTable.title],
                    durationSeconds = it[PodcastEpisodesTable.durationSeconds],
                    thumbnailUrl = it[PodcastEpisodesTable.thumbnailUrl], position = it[p.position],
                    status = if (includeAll) (if (it[p.hidden]) "missing" else "listed") else null,
                    firstSeenAt = it[p.firstSeenAt]?.toString(),
                )
            },
            next,
        )
    }
}
