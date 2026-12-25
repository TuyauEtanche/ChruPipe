package com.chrupipe.features.video

import org.jetbrains.exposed.sql.Table

/** Each profile's play queue ("Up next"), shared by all its devices */
object QueueTable : Table("queue") {
    val id = integer("id").autoIncrement()
    val userId = integer("user_id").index()
    val position = integer("position")
    val videoId = varchar("video_id", 500)
    val url = varchar("url", 2000).default("")
    val title = varchar("title", 500).default("")
    val uploader = varchar("uploader", 500).default("")
    val thumbnailUrl = varchar("thumbnail_url", 2000).default("")
    val duration = long("duration").default(0)
    override val primaryKey = PrimaryKey(id)
}

/** Channels a profile chose not to see in the Popular tab ("Don't show this") */
object PopularHiddenChannelsTable : Table("popular_hidden_channels") {
    val id = integer("id").autoIncrement()
    val userId = integer("user_id").index()
    /** [com.chrupipe.features.video.Popular.channelKey] of the channel link */
    val channelKey = varchar("channel_key", 1000)
    val channelUrl = varchar("channel_url", 1000)
    val channelName = varchar("channel_name", 500)
    val hiddenAt = long("hidden_at")
    override val primaryKey = PrimaryKey(id)
    init { uniqueIndex("popular_hidden_user_channel_unique", userId, channelKey) }
}

/** Videos a profile has hidden from its suggestions */
object HiddenVideosTable : Table("hidden_videos") {
    val id = integer("id").autoIncrement()
    val userId = integer("user_id").index()
    val videoId = varchar("video_id", 500)
    val title = varchar("title", 500)
    val uploader = varchar("uploader", 500)
    val thumbnailUrl = varchar("thumbnail_url", 2000)
    val hiddenAt = long("hidden_at")
    override val primaryKey = PrimaryKey(id)
    init { uniqueIndex("hidden_videos_user_video_unique", userId, videoId) }
}
