package com.chrupipe.features.downloads

import com.chrupipe.database.readTransaction
import org.jetbrains.exposed.sql.*
import org.jetbrains.exposed.sql.SqlExpressionBuilder.eq
import org.jetbrains.exposed.sql.transactions.transaction
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter

private val formatter = DateTimeFormatter.ISO_LOCAL_DATE_TIME

object DownloadRepository {

    /** The Downloads page: this user's downloads, without the ones being made for a phone */
    fun getAll(userId: Int): List<DownloadModel> = readTransaction {
        DownloadsTable.selectAll()
            .where { (DownloadsTable.userId eq userId) and (DownloadsTable.forPhone eq false) }
            .orderBy(DownloadsTable.createdAt, SortOrder.DESC)
            .map { it.toDownloadModel() }
    }

    /** Internal use (background jobs). Routes use [getForUser]. */
    fun getById(id: Int): DownloadModel? = readTransaction {
        DownloadsTable.selectAll()
            .where { DownloadsTable.id eq id }
            .firstOrNull()
            ?.toDownloadModel()
    }

    /** Who a download belongs to */
    fun ownerOf(id: Int): Int? = readTransaction {
        DownloadsTable.select(DownloadsTable.userId)
            .where { DownloadsTable.id eq id }
            .firstOrNull()?.get(DownloadsTable.userId)
    }

    /** File paths of this user's downloads */
    fun filePaths(userId: Int): List<String> = readTransaction {
        DownloadsTable.select(DownloadsTable.filePath)
            .where { DownloadsTable.userId eq userId }
            .map { it[DownloadsTable.filePath] }
    }

    /** The download, if it belongs to this user */
    fun getForUser(userId: Int, id: Int): DownloadModel? = readTransaction {
        DownloadsTable.selectAll()
            .where { (DownloadsTable.id eq id) and (DownloadsTable.userId eq userId) }
            .firstOrNull()
            ?.toDownloadModel()
    }

    fun create(
        userId: Int,
        videoId: String, title: String, uploader: String,
        thumbnailUrl: String, filePath: String,
        quality: String, isAudioOnly: Boolean,
        streamUrl: String?, audioStreamUrl: String?,
        subtitleUrl: String?, subtitleLanguage: String?,
        forPhone: Boolean = false
    ): Int = transaction {
        DownloadsTable.insert {
            it[DownloadsTable.userId] = userId
            it[DownloadsTable.videoId] = videoId
            it[DownloadsTable.title] = title
            it[DownloadsTable.uploader] = uploader
            it[DownloadsTable.thumbnailUrl] = thumbnailUrl
            it[DownloadsTable.filePath] = filePath
            it[DownloadsTable.quality] = quality
            it[DownloadsTable.isAudioOnly] = isAudioOnly
            it[DownloadsTable.streamUrl] = streamUrl
            it[DownloadsTable.audioStreamUrl] = audioStreamUrl
            it[DownloadsTable.subtitleUrl] = subtitleUrl
            it[DownloadsTable.subtitleLanguage] = subtitleLanguage
            it[DownloadsTable.forPhone] = forPhone
            it[status] = "PENDING"
            it[createdAt] = LocalDateTime.now()
        }[DownloadsTable.id]
    }

    fun updateProgress(id: Int, downloadedBytes: Long, fileSize: Long) = transaction {
        DownloadsTable.update({ DownloadsTable.id eq id }) {
            it[DownloadsTable.downloadedBytes] = downloadedBytes
            it[DownloadsTable.fileSize] = fileSize
            it[status] = "DOWNLOADING"
        }
    }

    /** At startup nothing is downloading: what still says so was cut off by the restart, and would say so forever */
    fun failInterrupted(): Int = transaction {
        DownloadsTable.update({ (DownloadsTable.status eq "PENDING") or (DownloadsTable.status eq "DOWNLOADING") }) {
            it[status] = "FAILED"
        }
    }

    fun markPaused(id: Int) = transaction {
        DownloadsTable.update({ DownloadsTable.id eq id }) {
            it[status] = "PAUSED"
        }
    }

    fun markPending(id: Int) = transaction {
        DownloadsTable.update({ DownloadsTable.id eq id }) {
            it[status] = "PENDING"
        }
    }

    fun markCompleted(id: Int, fileSize: Long) = transaction {
        DownloadsTable.update({ DownloadsTable.id eq id }) {
            it[DownloadsTable.fileSize] = fileSize
            it[downloadedBytes] = fileSize
            it[status] = "COMPLETED"
        }
    }

    fun markFailed(id: Int) = transaction {
        DownloadsTable.update({ DownloadsTable.id eq id }) {
            it[status] = "FAILED"
        }
    }

    fun delete(id: Int) = transaction {
        DownloadsTable.deleteWhere { DownloadsTable.id eq id }
    }

    /** This user's videos made for a phone that were started before [before] (left behind) */
    fun phoneDownloadsStartedBefore(userId: Int, before: LocalDateTime): List<DownloadModel> = readTransaction {
        DownloadsTable.selectAll()
            .where {
                (DownloadsTable.userId eq userId) and (DownloadsTable.forPhone eq true) and
                    (DownloadsTable.createdAt less before)
            }
            .map { it.toDownloadModel() }
    }

    /** Resets a FAILED download back to PENDING so it can be re-queued */
    fun resetForRetry(id: Int) = transaction {
        DownloadsTable.update({ DownloadsTable.id eq id }) {
            it[status] = "PENDING"
            it[downloadedBytes] = 0
            it[fileSize] = -1
        }
    }

    /**
     * Replaces what is stored about a download's streams with selectors (see DownloadSafety).
     * Old records kept the signed links themselves; this drops them once they've been read.
     */
    fun storeSelectors(id: Int, stream: String, audio: String?, subtitle: String?) = transaction {
        DownloadsTable.update({ DownloadsTable.id eq id }) {
            it[streamUrl] = stream
            it[audioStreamUrl] = audio
            it[subtitleUrl] = subtitle
        }
    }

    private fun ResultRow.toDownloadModel(): DownloadModel {
        val videoId = this[DownloadsTable.videoId]
        val stream = this[DownloadsTable.streamUrl]
        val audio = this[DownloadsTable.audioStreamUrl]
        val subtitle = this[DownloadsTable.subtitleUrl]
        return toDownloadModel(
            canRetry = com.chrupipe.features.downloads.DownloadSafety.storedPlan(videoId, stream, audio, subtitle) != null,
        )
    }

    private fun ResultRow.toDownloadModel(canRetry: Boolean) = DownloadModel(
        id = this[DownloadsTable.id],
        videoId = this[DownloadsTable.videoId],
        title = this[DownloadsTable.title],
        uploader = this[DownloadsTable.uploader],
        thumbnailUrl = this[DownloadsTable.thumbnailUrl],
        filePath = this[DownloadsTable.filePath],
        fileSize = this[DownloadsTable.fileSize],
        downloadedBytes = this[DownloadsTable.downloadedBytes],
        status = this[DownloadsTable.status],
        quality = this[DownloadsTable.quality],
        isAudioOnly = this[DownloadsTable.isAudioOnly],
        createdAt = this[DownloadsTable.createdAt].format(formatter),
        streamUrl = this[DownloadsTable.streamUrl],
        audioStreamUrl = this[DownloadsTable.audioStreamUrl],
        subtitleUrl = this[DownloadsTable.subtitleUrl],
        subtitleLanguage = this[DownloadsTable.subtitleLanguage],
        forPhone = this[DownloadsTable.forPhone],
        canRetry = canRetry,
        hasSubtitles = this[DownloadsTable.subtitleUrl] != null
    )
}
