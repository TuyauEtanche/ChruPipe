package com.chrupipe.features.library.repository

import com.chrupipe.models.*
import com.chrupipe.database.readTransaction
import org.jetbrains.exposed.sql.*
import org.jetbrains.exposed.sql.SqlExpressionBuilder.eq
import org.jetbrains.exposed.sql.SqlExpressionBuilder.like
import org.jetbrains.exposed.sql.transactions.transaction
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter
import com.chrupipe.features.library.HistoryTable
import com.chrupipe.connect.Notice
import com.chrupipe.connect.SyncedKeys
import com.chrupipe.connect.SyncedValuesRepository
import kotlinx.serialization.json.JsonPrimitive
import com.chrupipe.util.Watched
import java.time.Duration

private val formatter = DateTimeFormatter.ISO_LOCAL_DATE_TIME

// ─────────────────────────────────────────────
// HISTORY REPOSITORY
// ─────────────────────────────────────────────

object HistoryRepository {
    private const val LATE_MS = 5_000L
    private const val MAX_AGE_MS = 30L * 24 * 3600 * 1000

    fun getAll(userId: Int): List<HistoryModel> = readTransaction {
        HistoryTable.selectAll()
            .where { HistoryTable.userId eq userId }
            .orderBy(HistoryTable.watchedAt, SortOrder.DESC)
            .map { row ->
                HistoryModel(
                    id = row[HistoryTable.id],
                    videoId = row[HistoryTable.videoId],
                    title = row[HistoryTable.title],
                    uploader = row[HistoryTable.uploader],
                    thumbnailUrl = row[HistoryTable.thumbnailUrl],
                    duration = row[HistoryTable.duration],
                    watchedAt = row[HistoryTable.watchedAt].format(formatter),
                    watchedSeconds = row[HistoryTable.watchedSeconds],
                    service = serviceOf(row[HistoryTable.videoId]),
                    url = row[HistoryTable.url]
                )
            }
    }

    /** Where to resume a video, by the app's rule (useWatchProgress.ts): not under 10 s, nor when watched to the end */
    fun resumePosition(userId: Int, videoId: String): Long? = readTransaction {
        HistoryTable.selectAll()
            .where { (HistoryTable.videoId eq videoId) and (HistoryTable.userId eq userId) }
            .firstOrNull()
            ?.let { row ->
                val duration = row[HistoryTable.duration]
                row[HistoryTable.watchedSeconds].takeIf { it > 10 && (duration <= 0 || it < duration - 15) }
            }
    }

    /**
     * History doesn't store where a video is from, so the id tells: a Movies & TV
     * one starts with "movies:", an Archive one is "<source>:<key>". A web link (another site) is not, and everything
     * else is a YouTube id. The same rule as the app's rowVideo.
     */
    private fun serviceOf(videoId: String): String {
        if (videoId.startsWith("movies:")) return "movies"
        val link = videoId.startsWith("http://", ignoreCase = true) || videoId.startsWith("https://", ignoreCase = true)
        return if (!link && ':' in videoId) "archive" else "youtube"
    }

    /** A Movies & TV entry of a profile that keeps no history for that side */
    fun refused(userId: Int, videoId: String): Boolean = videoId.startsWith("movies:") &&
        (SyncedValuesRepository.list(userId).values[SyncedKeys.MOVIES_HISTORY] as? JsonPrimitive)?.content == "off"

    /**
     * Records watching a video (moving it to the top of History).
     * watchedSeconds < 0 means "just opened it": keep the saved position.
     *
     * The newest position wins: a save says how long ago the player was there
     * (an age, because devices' clocks aren't trusted), and one older than what
     * is stored changes nothing. Returns whether other devices should hear of it.
     */
    fun add(userId: Int, request: AddToHistoryRequest): Notice = transaction {
        if (refused(userId, request.videoId)) return@transaction Notice.NONE
        val previous = HistoryTable.selectAll()
            .where { (HistoryTable.videoId eq request.videoId) and (HistoryTable.userId eq userId) }
            .firstOrNull()
        val opened = request.watchedSeconds < 0
        val ageMs = if (opened) 0 else request.ageMs.coerceIn(0, MAX_AGE_MS)
        val now = LocalDateTime.now()
        val savedAt = now.minus(Duration.ofMillis(ageMs))
        if (ageMs > LATE_MS && previous != null &&
            savedAt.isBefore(minOf(previous[HistoryTable.watchedAt], now).minus(Duration.ofMillis(LATE_MS)))
        ) return@transaction Notice.NONE
        val seconds = if (request.watchedSeconds < 0) previous?.get(HistoryTable.watchedSeconds) ?: 0 else request.watchedSeconds
        val url = request.url.ifBlank { previous?.get(HistoryTable.url) ?: "" }
        // What the player doesn't know (yet) is kept
        val duration = if (request.duration > 0) request.duration else previous?.get(HistoryTable.duration) ?: request.duration
        // Remove old entry for same video if exists (update to latest watch)
        HistoryTable.deleteWhere { (HistoryTable.videoId eq request.videoId) and (HistoryTable.userId eq userId) }
        HistoryTable.insert {
            it[HistoryTable.userId] = userId
            it[HistoryTable.url] = url
            it[videoId] = request.videoId
            it[title] = request.title.ifBlank { previous?.get(HistoryTable.title) ?: "" }
            it[uploader] = request.uploader.ifBlank { previous?.get(HistoryTable.uploader) ?: "" }
            it[thumbnailUrl] = request.thumbnailUrl.ifBlank { previous?.get(HistoryTable.thumbnailUrl) ?: "" }
            it[HistoryTable.duration] = duration
            it[watchedAt] = savedAt
            it[watchedSeconds] = seconds
        }
        val watchedMarkChanged = previous != null &&
            Watched.isWatched(previous[HistoryTable.watchedSeconds], previous[HistoryTable.duration]) !=
            Watched.isWatched(seconds, duration)
        if (previous == null || opened || watchedMarkChanged) Notice.NOW else Notice.LATER
    }

    fun import(userId: Int, items: List<HistoryModel>): CategoryImportSummary = transaction {
        var added = 0
        var updated = 0
        var alreadyExisted = 0

        items.filterNot { refused(userId, it.videoId) }.forEach { item ->
            val parsedWatchedAt = LocalDateTime.parse(item.watchedAt)
            val existing = HistoryTable.selectAll()
                .where { (HistoryTable.videoId eq item.videoId) and (HistoryTable.userId eq userId) }
                .firstOrNull()

            if (existing == null) {
                HistoryTable.insert {
                    it[HistoryTable.userId] = userId
                    it[HistoryTable.url] = item.url
                    it[videoId] = item.videoId
                    it[title] = item.title
                    it[uploader] = item.uploader
                    it[thumbnailUrl] = item.thumbnailUrl
                    it[duration] = item.duration
                    it[HistoryTable.watchedAt] = parsedWatchedAt
                    it[HistoryTable.watchedSeconds] = item.watchedSeconds
                }
                added += 1
            } else {
                val currentWatchedAt = existing[HistoryTable.watchedAt]
                val currentSeconds = existing[HistoryTable.watchedSeconds]
                val shouldUpdate = parsedWatchedAt.isAfter(currentWatchedAt) || item.watchedSeconds > currentSeconds

                if (shouldUpdate) {
                    HistoryTable.update({ (HistoryTable.videoId eq item.videoId) and (HistoryTable.userId eq userId) }) {
                        it[HistoryTable.title] = item.title
                        it[HistoryTable.uploader] = item.uploader
                        it[HistoryTable.thumbnailUrl] = item.thumbnailUrl
                        it[HistoryTable.duration] = item.duration
                        it[HistoryTable.watchedAt] = parsedWatchedAt
                        it[HistoryTable.watchedSeconds] = maxOf(currentSeconds, item.watchedSeconds)
                        if (item.url.isNotBlank()) it[HistoryTable.url] = item.url
                    }
                    updated += 1
                } else {
                    alreadyExisted += 1
                }
            }
        }

        CategoryImportSummary(
            added = added,
            updated = updated,
            alreadyExisted = alreadyExisted
        )
    }

    fun deleteOne(userId: Int, id: Int) = transaction {
        HistoryTable.deleteWhere { (HistoryTable.id eq id) and (HistoryTable.userId eq userId) }
    }

    /** All of a profile's history, or only the ids starting with [prefix] */
    fun clearAll(userId: Int, prefix: String? = null) = transaction {
        HistoryTable.deleteWhere {
            if (prefix == null) HistoryTable.userId eq userId
            else (HistoryTable.userId eq userId) and (HistoryTable.videoId like "$prefix%")
        }
    }
}
