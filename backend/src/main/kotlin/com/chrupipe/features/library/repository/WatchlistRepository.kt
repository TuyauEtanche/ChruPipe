package com.chrupipe.features.library.repository

import com.chrupipe.models.*
import com.chrupipe.database.readTransaction
import org.jetbrains.exposed.sql.*
import org.jetbrains.exposed.sql.SqlExpressionBuilder.eq
import org.jetbrains.exposed.sql.transactions.transaction
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter
import com.chrupipe.features.library.WatchlistTable

private val formatter = DateTimeFormatter.ISO_LOCAL_DATE_TIME

// ─────────────────────────────────────────────
// WATCHLIST REPOSITORY
// ─────────────────────────────────────────────

object WatchlistRepository {

    fun getAll(userId: Int): List<WatchlistModel> = readTransaction {
        WatchlistTable.selectAll()
            .where { WatchlistTable.userId eq userId }
            .orderBy(WatchlistTable.addedAt, SortOrder.DESC)
            .map { row ->
                WatchlistModel(
                    id = row[WatchlistTable.id],
                    videoId = row[WatchlistTable.videoId],
                    title = row[WatchlistTable.title],
                    uploader = row[WatchlistTable.uploader],
                    thumbnailUrl = row[WatchlistTable.thumbnailUrl],
                    duration = row[WatchlistTable.duration],
                    addedAt = row[WatchlistTable.addedAt].format(formatter)
                )
            }
    }

    /** False if it was already there */
    fun add(userId: Int, request: AddToWatchlistRequest): Boolean = transaction {
        WatchlistTable.insertIgnore {
            it[WatchlistTable.userId] = userId
            it[videoId] = request.videoId
            it[title] = request.title
            it[uploader] = request.uploader
            it[thumbnailUrl] = request.thumbnailUrl
            it[duration] = request.duration
            it[addedAt] = LocalDateTime.now()
        }.insertedCount > 0
    }

    fun import(userId: Int, items: List<WatchlistModel>): CategoryImportSummary = transaction {
        var added = 0
        var alreadyExisted = 0

        items.forEach { item ->
            val existing = WatchlistTable.selectAll()
                .where { (WatchlistTable.videoId eq item.videoId) and (WatchlistTable.userId eq userId) }
                .firstOrNull()

            if (existing != null) {
                alreadyExisted += 1
                return@forEach
            }

            WatchlistTable.insert {
                it[WatchlistTable.userId] = userId
                it[videoId] = item.videoId
                it[title] = item.title
                it[uploader] = item.uploader
                it[thumbnailUrl] = item.thumbnailUrl
                it[duration] = item.duration
                it[addedAt] = LocalDateTime.parse(item.addedAt)
            }
            added += 1
        }

        CategoryImportSummary(added = added, alreadyExisted = alreadyExisted)
    }

    fun remove(userId: Int, id: Int) = transaction {
        WatchlistTable.deleteWhere { (WatchlistTable.id eq id) and (WatchlistTable.userId eq userId) }
    }
}
