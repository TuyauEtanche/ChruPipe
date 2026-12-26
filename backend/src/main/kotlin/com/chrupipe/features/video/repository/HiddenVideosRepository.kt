package com.chrupipe.features.video.repository

import com.chrupipe.features.video.HiddenVideo
import com.chrupipe.features.video.HiddenVideosTable
import com.chrupipe.features.video.HideVideoRequest
import org.jetbrains.exposed.sql.*
import org.jetbrains.exposed.sql.SqlExpressionBuilder.eq
import org.jetbrains.exposed.sql.SqlExpressionBuilder.inList
import org.jetbrains.exposed.sql.transactions.transaction

/** Each profile's videos hidden from its suggestions */
object HiddenVideosRepository {
    const val MAX_HIDDEN = 2000

    /** Ids are matched exactly, so one that doesn't fit is refused rather than cut */
    const val MAX_ID_LENGTH = 500

    /** Newest first */
    fun list(userId: Int): List<HiddenVideo> = transaction {
        HiddenVideosTable.selectAll().where { HiddenVideosTable.userId eq userId }
            .orderBy(HiddenVideosTable.hiddenAt to SortOrder.DESC, HiddenVideosTable.id to SortOrder.DESC)
            .map {
                HiddenVideo(
                    videoId = it[HiddenVideosTable.videoId],
                    title = it[HiddenVideosTable.title],
                    uploader = it[HiddenVideosTable.uploader],
                    thumbnailUrl = it[HiddenVideosTable.thumbnailUrl],
                    hiddenAt = it[HiddenVideosTable.hiddenAt],
                )
            }
    }

    fun ids(userId: Int): List<String> = transaction {
        HiddenVideosTable.select(HiddenVideosTable.videoId)
            .where { HiddenVideosTable.userId eq userId }
            .map { it[HiddenVideosTable.videoId] }
    }

    /** Hides a video (hiding it again changes nothing). Over the limit, the oldest one is dropped. False if it was hidden already. */
    fun hide(userId: Int, request: HideVideoRequest): Boolean = transaction {
        val exists = HiddenVideosTable.selectAll().where {
            (HiddenVideosTable.userId eq userId) and (HiddenVideosTable.videoId eq request.videoId)
        }.count() > 0
        if (exists) return@transaction false

        val excess = HiddenVideosTable.selectAll().where { HiddenVideosTable.userId eq userId }.count() - MAX_HIDDEN + 1
        if (excess > 0) {
            val oldest = HiddenVideosTable.select(HiddenVideosTable.id)
                .where { HiddenVideosTable.userId eq userId }
                .orderBy(HiddenVideosTable.hiddenAt to SortOrder.ASC, HiddenVideosTable.id to SortOrder.ASC)
                .limit(excess.toInt())
                .map { it[HiddenVideosTable.id] }
            HiddenVideosTable.deleteWhere { HiddenVideosTable.id inList oldest }
        }

        HiddenVideosTable.insert {
            it[HiddenVideosTable.userId] = userId
            it[videoId] = request.videoId
            it[title] = request.title.take(500)
            it[uploader] = request.uploader.take(500)
            it[thumbnailUrl] = request.thumbnailUrl.take(2000)
            it[hiddenAt] = System.currentTimeMillis()
        }
        true
    }

    /** False if it wasn't hidden */
    fun unhide(userId: Int, videoId: String): Boolean = transaction {
        HiddenVideosTable.deleteWhere { (HiddenVideosTable.userId eq userId) and (HiddenVideosTable.videoId eq videoId) } > 0
    }

    /** Called inside the transaction that deletes a profile */
    fun deleteAll(userId: Int) {
        HiddenVideosTable.deleteWhere { HiddenVideosTable.userId eq userId }
    }
}
