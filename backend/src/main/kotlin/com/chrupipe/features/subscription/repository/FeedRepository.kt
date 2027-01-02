package com.chrupipe.features.subscription.repository

import com.chrupipe.util.cleanChannelName
import com.chrupipe.models.*
import com.chrupipe.database.readTransaction
import org.jetbrains.exposed.sql.*
import org.jetbrains.exposed.sql.SqlExpressionBuilder.eq
import org.jetbrains.exposed.sql.SqlExpressionBuilder.notInList
import org.jetbrains.exposed.sql.transactions.transaction
import com.chrupipe.features.subscription.FeedChannelStateTable
import com.chrupipe.features.subscription.FeedVideosTable

// ─────────────────────────────────────────────
// FEED REPOSITORY
// ─────────────────────────────────────────────

object FeedRepository {

    /** Newest cached videos across the given channels. */
    fun getFeed(channelUrls: Collection<String>, limit: Int): List<VideoModel> = readTransaction {
        if (channelUrls.isEmpty()) return@readTransaction emptyList()
        FeedVideosTable.selectAll()
            .where { FeedVideosTable.channelUrl inList channelUrls }
            .orderBy(FeedVideosTable.uploadDateTimestamp, SortOrder.DESC_NULLS_LAST)
            .limit(limit)
            .map(::rowToVideo)
    }

    /** Cached videos for one channel (used to carry known durations over between refreshes). */
    fun getChannelVideos(channelKey: String): List<VideoModel> = readTransaction {
        FeedVideosTable.selectAll()
            .where { FeedVideosTable.channelUrl eq channelKey }
            .map(::rowToVideo)
    }

    private fun rowToVideo(row: ResultRow) = VideoModel(
        id = row[FeedVideosTable.videoId],
        title = row[FeedVideosTable.title],
        uploader = cleanChannelName(row[FeedVideosTable.uploader]),
        uploaderUrl = row[FeedVideosTable.uploaderUrl],
        duration = row[FeedVideosTable.duration],
        viewCount = row[FeedVideosTable.viewCount],
        uploadDate = row[FeedVideosTable.uploadDate],
        uploadDateTimestamp = row[FeedVideosTable.uploadDateTimestamp],
        thumbnailUrl = row[FeedVideosTable.thumbnailUrl],
        isLive = row[FeedVideosTable.isLive],
        isShort = row[FeedVideosTable.isShort],
        isMembersOnly = row[FeedVideosTable.isMembersOnly],
        url = row[FeedVideosTable.url],
        service = row[FeedVideosTable.service]
    )

    /** channelUrl -> last successful or failed fetch time (epoch ms). */
    fun lastFetchedTimes(): Map<String, Long> = readTransaction {
        FeedChannelStateTable.selectAll().associate {
            it[FeedChannelStateTable.channelUrl] to it[FeedChannelStateTable.lastFetchedAt]
        }
    }

    /** Replace a channel's cached videos with a fresh fetch. */
    fun replaceChannel(channelKey: String, videos: List<VideoModel>, fetchedAt: Long) = transaction {
        FeedVideosTable.deleteWhere { FeedVideosTable.channelUrl eq channelKey }
        FeedVideosTable.batchInsert(videos.distinctBy { it.url }) { v ->
            this[FeedVideosTable.channelUrl] = channelKey
            this[FeedVideosTable.videoId] = v.id
            this[FeedVideosTable.url] = v.url
            this[FeedVideosTable.title] = v.title
            this[FeedVideosTable.uploader] = v.uploader
            this[FeedVideosTable.uploaderUrl] = v.uploaderUrl
            this[FeedVideosTable.duration] = v.duration
            this[FeedVideosTable.viewCount] = v.viewCount
            this[FeedVideosTable.uploadDate] = v.uploadDate
            this[FeedVideosTable.uploadDateTimestamp] = v.uploadDateTimestamp
            this[FeedVideosTable.thumbnailUrl] = v.thumbnailUrl
            this[FeedVideosTable.isLive] = v.isLive
            this[FeedVideosTable.isShort] = v.isShort
            this[FeedVideosTable.isMembersOnly] = v.isMembersOnly
            this[FeedVideosTable.service] = v.service
        }
        FeedChannelStateTable.upsert {
            it[FeedChannelStateTable.channelUrl] = channelKey
            it[lastFetchedAt] = fetchedAt
            it[lastError] = null
        }
    }

    /** Record a failed fetch but keep the old videos, so the feed still shows them. */
    fun markFailed(channelKey: String, fetchedAt: Long, error: String) = transaction {
        FeedChannelStateTable.upsert {
            it[FeedChannelStateTable.channelUrl] = channelKey
            it[lastFetchedAt] = fetchedAt
            it[lastError] = error.take(1000)
        }
    }

    /** Drop cached data for channels that are no longer subscribed. */
    fun pruneExcept(channelUrls: Collection<String>) = transaction {
        FeedVideosTable.deleteWhere { FeedVideosTable.channelUrl notInList channelUrls }
        FeedChannelStateTable.deleteWhere { FeedChannelStateTable.channelUrl notInList channelUrls }
    }
}
