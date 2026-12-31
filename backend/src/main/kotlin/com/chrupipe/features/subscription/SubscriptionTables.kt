package com.chrupipe.features.subscription

import org.jetbrains.exposed.sql.Table
import org.jetbrains.exposed.sql.javatime.datetime

object SubscriptionsTable : Table("subscriptions") {
    val id = integer("id").autoIncrement()
    // Owner (users.id). Null only for data from before profiles existed; it is
    // given to the first account created.
    val userId = integer("user_id").nullable().index()
    val channelId = varchar("channel_id", 500)
    val channelName = varchar("channel_name", 500)
    val channelUrl = varchar("channel_url", 1000)
    val avatarUrl = varchar("avatar_url", 2000).default("")
    val subscribedAt = datetime("subscribed_at")
    override val primaryKey = PrimaryKey(id)
    init { uniqueIndex("subscriptions_user_channel_unique", userId, channelId) }
}

/** Cached uploads from subscribed channels, filled in by FeedRefresher. */
object FeedVideosTable : Table("feed_videos") {
    val id = integer("id").autoIncrement()
    val channelUrl = text("channel_url").index()
    val videoId = text("video_id")
    val url = text("url")
    val title = text("title")
    val uploader = text("uploader")
    val uploaderUrl = text("uploader_url")
    val duration = long("duration")
    val viewCount = long("view_count")
    val uploadDate = text("upload_date")
    val uploadDateTimestamp = long("upload_date_ts").nullable().index()
    val thumbnailUrl = text("thumbnail_url")
    val isLive = bool("is_live").default(false)
    val isShort = bool("is_short").default(false)
    val service = text("service")
    val isMembersOnly = bool("is_members_only").nullable() // null = not checked yet
    override val primaryKey = PrimaryKey(id)
}

/** When each subscribed channel was last fetched for the feed. */
object FeedChannelStateTable : Table("feed_channel_state") {
    val channelUrl = text("channel_url")
    val lastFetchedAt = long("last_fetched_at")
    val lastError = text("last_error").nullable()
    override val primaryKey = PrimaryKey(channelUrl)
}
