package com.chrupipe.features.video.repository

import com.chrupipe.features.video.QueueTable
import com.chrupipe.services.ConnectVideo
import kotlinx.serialization.Serializable
import com.chrupipe.database.readTransaction
import org.jetbrains.exposed.sql.*
import org.jetbrains.exposed.sql.SqlExpressionBuilder.eq
import org.jetbrains.exposed.sql.transactions.transaction

@Serializable
data class QueueItem(val id: Int, val video: ConnectVideo)

/** Each profile's play queue, in order. Shared by all of the profile's devices. */
object QueueRepository {
    const val MAX_ITEMS = 200

    fun list(userId: Int): List<QueueItem> = readTransaction {
        QueueTable.selectAll()
            .where { QueueTable.userId eq userId }
            .orderBy(QueueTable.position)
            .map { row ->
                QueueItem(
                    row[QueueTable.id],
                    ConnectVideo(
                        videoId = row[QueueTable.videoId],
                        url = row[QueueTable.url],
                        title = row[QueueTable.title],
                        uploader = row[QueueTable.uploader],
                        thumbnailUrl = row[QueueTable.thumbnailUrl],
                        duration = row[QueueTable.duration],
                    )
                )
            }
    }

    /**
     * Adds a video at the end, or right at the front with [next] ("Play next").
     * A video already in the queue is moved rather than added twice.
     * Returns false if the queue is full.
     */
    fun add(userId: Int, video: ConnectVideo, next: Boolean): Boolean = transaction {
        QueueTable.deleteWhere { (QueueTable.userId eq userId) and (QueueTable.videoId eq video.videoId) }
        val count = QueueTable.selectAll().where { QueueTable.userId eq userId }.count()
        if (count >= MAX_ITEMS) return@transaction false
        val positions = QueueTable.select(QueueTable.position).where { QueueTable.userId eq userId }.map { it[QueueTable.position] }
        val position = if (next) (positions.minOrNull() ?: 0) - 1 else (positions.maxOrNull() ?: -1) + 1
        QueueTable.insert {
            it[QueueTable.userId] = userId
            it[QueueTable.position] = position
            it[videoId] = video.videoId.take(500)
            it[url] = video.url.take(2000)
            it[title] = video.title.take(500)
            it[uploader] = video.uploader.take(500)
            it[thumbnailUrl] = video.thumbnailUrl.take(2000)
            it[duration] = video.duration
        }
        true
    }

    fun remove(userId: Int, id: Int) = transaction {
        QueueTable.deleteWhere { (QueueTable.id eq id) and (QueueTable.userId eq userId) }
    }

    /** Removes a video by its id (it started playing) */
    fun removeVideo(userId: Int, videoId: String) = transaction {
        QueueTable.deleteWhere { (QueueTable.userId eq userId) and (QueueTable.videoId eq videoId) }
    }

    fun clear(userId: Int) = transaction {
        QueueTable.deleteWhere { QueueTable.userId eq userId }
    }

    /** Takes the first video off the queue, or null if it's empty */
    fun pop(userId: Int): ConnectVideo? = transaction {
        val first = list(userId).firstOrNull() ?: return@transaction null
        QueueTable.deleteWhere { QueueTable.id eq first.id }
        first.video
    }
}
