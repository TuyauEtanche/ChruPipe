package com.chrupipe.features.library.repository

import com.chrupipe.models.*
import com.chrupipe.database.readTransaction
import org.jetbrains.exposed.sql.*
import org.jetbrains.exposed.sql.SqlExpressionBuilder.eq
import org.jetbrains.exposed.sql.transactions.transaction
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter
import com.chrupipe.features.library.HistoryTable
import com.chrupipe.connect.Notice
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

    /**
     * History doesn't store where a video is from, so the id tells: an Archive
     * one is "<source>:<key>". A web link (another site) is not, and everything
     * else is a YouTube id. The same rule as the app's rowVideo.
     */
    private fun serviceOf(videoId: String): String {
        val link = videoId.startsWith("http://", ignoreCase = true) || videoId.startsWith("https://", ignoreCase = true)
        return if (!link && ':' in videoId) "archive" else "youtube"
    }

    /**
     * Records watching a video (moving it to the top of History).
     * watchedSeconds < 0 means "just opened it": keep the saved position.
     *
     * The newest position wins: a save says how long ago the player was there
     * (an age, because devices' clocks aren't trusted), and one older than what
     * is stored changes nothing. Returns whether other devices should hear of it.
     */
    fun add(userId: Int, request: AddToHistoryRequest): Notice = transaction {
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
        // Remove old entry for same video if exists (update to latest watch)
        HistoryTable.deleteWhere { (HistoryTable.videoId eq request.videoId) and (HistoryTable.userId eq userId) }
        HistoryTable.insert {
            it[HistoryTable.userId] = userId
            it[HistoryTable.url] = url
            it[videoId] = request.videoId
            it[title] = request.title
            it[uploader] = request.uploader
            it[thumbnailUrl] = request.thumbnailUrl
            it[duration] = request.duration
            it[watchedAt] = savedAt
            it[watchedSeconds] = seconds
        }
        val watchedMarkChanged = previous != null &&
            Watched.isWatched(previous[HistoryTable.watchedSeconds], previous[HistoryTable.duration]) !=
            Watched.isWatched(seconds, request.duration)
        if (previous == null || opened || watchedMarkChanged) Notice.NOW else Notice.LATER
    }

    fun import(userId: Int, items: List<HistoryModel>): CategoryImportSummary = transaction {
        var added = 0
        var updated = 0
        var alreadyExisted = 0

        items.forEach { item ->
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

    fun clearAll(userId: Int) = transaction {
        HistoryTable.deleteWhere { HistoryTable.userId eq userId }
    }
}
