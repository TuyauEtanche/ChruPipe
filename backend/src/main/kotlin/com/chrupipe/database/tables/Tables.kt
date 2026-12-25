package com.chrupipe.database.tables

import org.jetbrains.exposed.sql.Table
import org.jetbrains.exposed.sql.javatime.datetime

/** Profiles. The first one created is an admin and receives pre-existing data. */
object UsersTable : Table("users") {
    val id = integer("id").autoIncrement()
    val username = varchar("username", 64).uniqueIndex()
    val passwordHash = varchar("password_hash", 300)
    val isAdmin = bool("is_admin").default(false)
    val createdAt = datetime("created_at")
    // Downloads permission. Null only for profiles made before this setting
    // existed: those keep downloading if they're admins.
    val canDownload = bool("can_download").nullable()
    // Download storage limit in MB; null = no limit
    val downloadQuotaMb = long("download_quota_mb").nullable()
    // Must pick a new password before using the app: set when an admin
    // chose it, or when it no longer meets the password rules
    val passwordChangeRequired = bool("password_change_required").default(false)
    // Optional sides of the app this profile turned on (util/Sides), comma-separated
    // ids; null or empty = none
    val enabledSides = text("enabled_sides").nullable()
    override val primaryKey = PrimaryKey(id)
}

/** Login sessions. Only a SHA-256 hash of each session token is stored. */
object SessionsTable : Table("sessions") {
    val tokenHash = varchar("token_hash", 64)
    val userId = integer("user_id").references(UsersTable.id).index()
    val createdAt = long("created_at")
    val expiresAt = long("expires_at")
    override val primaryKey = PrimaryKey(tokenHash)
}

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
    /** [com.chrupipe.util.Popular.channelKey] of the channel link */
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
