package com.chrupipe.database.tables

import org.jetbrains.exposed.sql.Table
import org.jetbrains.exposed.sql.javatime.datetime

object HistoryTable : Table("history") {
    val id = integer("id").autoIncrement()
    // Owner (users.id). Null only for data from before profiles existed; it is
    // given to the first account created.
    val userId = integer("user_id").nullable().index()
    val videoId = varchar("video_id", 500)
    val url = varchar("url", 2000).default("")
    val title = varchar("title", 500)
    val uploader = varchar("uploader", 500)
    val thumbnailUrl = varchar("thumbnail_url", 2000)
    val duration = long("duration")
    val watchedAt = datetime("watched_at")
    val watchedSeconds = long("watched_seconds").default(0)
    override val primaryKey = PrimaryKey(id)
}

object WatchlistTable : Table("watchlist") {
    val id = integer("id").autoIncrement()
    // Owner (users.id). Null only for data from before profiles existed; it is
    // given to the first account created.
    val userId = integer("user_id").nullable().index()
    val videoId = varchar("video_id", 500)
    val title = varchar("title", 500)
    val uploader = varchar("uploader", 500)
    val thumbnailUrl = varchar("thumbnail_url", 2000)
    val duration = long("duration")
    val addedAt = datetime("added_at")
    override val primaryKey = PrimaryKey(id)
    init { uniqueIndex("watchlist_user_video_unique", userId, videoId) }
}

object PlaylistsTable : Table("playlists") {
    val id = integer("id").autoIncrement()
    // Owner (users.id). Null only for data from before profiles existed; it is
    // given to the first account created.
    val userId = integer("user_id").nullable().index()
    val name = varchar("name", 200)
    val description = varchar("description", 1000).default("")
    val createdAt = datetime("created_at")
    override val primaryKey = PrimaryKey(id)
}

object PlaylistItemsTable : Table("playlist_items") {
    val id = integer("id").autoIncrement()
    val playlistId = integer("playlist_id").references(PlaylistsTable.id)
    val videoId = varchar("video_id", 500)
    val url = varchar("url", 2000).default("")
    val title = varchar("title", 500)
    val uploader = varchar("uploader", 500)
    val thumbnailUrl = varchar("thumbnail_url", 2000)
    val duration = long("duration")
    val addedAt = datetime("added_at")
    val position = integer("position").default(0)
    override val primaryKey = PrimaryKey(id)
}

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

object DownloadsTable : Table("downloads") {
    val id = integer("id").autoIncrement()
    // Owner (users.id). Null only for data from before profiles existed; it is
    // given to the first account created.
    val userId = integer("user_id").nullable().index()
    val videoId = varchar("video_id", 500)
    val title = varchar("title", 500)
    val uploader = varchar("uploader", 500)
    val thumbnailUrl = varchar("thumbnail_url", 2000)
    val filePath = varchar("file_path", 2000)
    val fileSize = long("file_size").default(-1)
    val downloadedBytes = long("downloaded_bytes").default(0)
    val status = varchar("status", 20).default("PENDING")
    val quality = varchar("quality", 50)
    val isAudioOnly = bool("is_audio_only").default(false)
    val createdAt = datetime("created_at")
    // Stored so that FAILED downloads can be retried without going back to the watch page
    val streamUrl = varchar("stream_url", 4000).nullable()
    val audioStreamUrl = varchar("audio_stream_url", 4000).nullable()
    val subtitleUrl = varchar("subtitle_url", 4000).nullable()
    val subtitleLanguage = varchar("subtitle_language", 100).nullable()
    // An MP4 made for a phone to save; deleted once the phone has it (or after a day)
    val forPhone = bool("for_phone").default(false)
    override val primaryKey = PrimaryKey(id)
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
    override val primaryKey = PrimaryKey(id)
}

/** When each subscribed channel was last fetched for the feed. */
object FeedChannelStateTable : Table("feed_channel_state") {
    val channelUrl = text("channel_url")
    val lastFetchedAt = long("last_fetched_at")
    val lastError = text("last_error").nullable()
    override val primaryKey = PrimaryKey(channelUrl)
}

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

// ── Music library (each profile's own; kept apart from the video tables so
// followed artists don't fill the video feed and songs stay out of video
// playlists). Times are epoch milliseconds. ──────────────────────────────

/** Liked songs */
object MusicLikesTable : Table("music_likes") {
    val id = integer("id").autoIncrement()
    val userId = integer("user_id").index()
    val videoId = varchar("video_id", 20)
    val title = varchar("title", 500)
    val artist = varchar("artist", 500)
    val artistUrl = varchar("artist_url", 1000).default("")
    val thumbnailUrl = varchar("thumbnail_url", 2000).default("")
    val duration = long("duration").default(0)
    val likedAt = long("liked_at")
    override val primaryKey = PrimaryKey(id)
    init { uniqueIndex("music_likes_user_video_unique", userId, videoId) }
}

/** Playlists made in the Music tab */
object MusicPlaylistsTable : Table("music_playlists") {
    val id = integer("id").autoIncrement()
    val userId = integer("user_id").index()
    val name = varchar("name", 200)
    val createdAt = long("created_at")
    val updatedAt = long("updated_at")
    override val primaryKey = PrimaryKey(id)
}

object MusicPlaylistItemsTable : Table("music_playlist_items") {
    val id = integer("id").autoIncrement()
    val playlistId = integer("playlist_id").references(MusicPlaylistsTable.id).index()
    val position = integer("position")
    val videoId = varchar("video_id", 20)
    val title = varchar("title", 500)
    val artist = varchar("artist", 500)
    val artistUrl = varchar("artist_url", 1000).default("")
    val thumbnailUrl = varchar("thumbnail_url", 2000).default("")
    val duration = long("duration").default(0)
    override val primaryKey = PrimaryKey(id)
}

/** Followed artists (YouTube channel ids) */
object MusicArtistsTable : Table("music_artists") {
    val id = integer("id").autoIncrement()
    val userId = integer("user_id").index()
    val channelId = varchar("channel_id", 40)
    val name = varchar("name", 500)
    val thumbnailUrl = varchar("thumbnail_url", 2000).default("")
    val followedAt = long("followed_at")
    override val primaryKey = PrimaryKey(id)
    init { uniqueIndex("music_artists_user_channel_unique", userId, channelId) }
}

/** YouTube Music albums and playlists saved to the library */
object MusicSavedTable : Table("music_saved") {
    val id = integer("id").autoIncrement()
    val userId = integer("user_id").index()
    val listId = varchar("list_id", 64)
    val kind = varchar("kind", 20)
    val title = varchar("title", 500)
    val subtitle = varchar("subtitle", 500).default("")
    val thumbnailUrl = varchar("thumbnail_url", 2000).default("")
    val trackCount = long("track_count").default(-1)
    val savedAt = long("saved_at")
    override val primaryKey = PrimaryKey(id)
    init { uniqueIndex("music_saved_user_list_unique", userId, listId) }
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

// ─────────────────────────────────────────────
// Streamer VOD archives (external archives, e.g. archive.wubby.tv)
// ─────────────────────────────────────────────

object ArchiveVodsTable : Table("archive_vods") {
    val id = integer("id").autoIncrement()
    val archiveSource = varchar("source", 50)
    val key = varchar("key", 500)
    val archiveName = varchar("archive_name", 500).default("")
    val streamStartUnix = long("stream_start_unix").nullable()
    /** yyyy-mm-dd */
    val streamDate = varchar("stream_date", 10).nullable().index()
    val sizeBytes = long("size_bytes").default(0)
    val durationSec = long("duration_sec").nullable()
    val title = varchar("title", 500).default("")
    val originalTitle = varchar("original_title", 500).nullable()
    /** kick / twitch / both */
    val platform = varchar("platform", 10).nullable()
    val youtubeId = varchar("youtube_id", 20).nullable()
    val kickId = varchar("kick_id", 50).nullable()
    val thumbnailUrl = varchar("thumbnail_url", 2000).nullable()
    /** youtube / kick / archive */
    val titleSource = varchar("title_source", 10).default("archive")
    val firstSeenAt = long("first_seen_at")
    override val primaryKey = PrimaryKey(id)
    init { uniqueIndex("archive_vods_source_key_unique", archiveSource, key) }
}

object ArchiveYoutubeMetaTable : Table("archive_youtube_meta") {
    val youtubeId = varchar("youtube_id", 20)
    val archiveSource = varchar("source", 50)
    val title = varchar("title", 500)
    val originalTitle = varchar("original_title", 500).nullable()
    val streamDate = varchar("stream_date", 10).nullable().index()
    val platform = varchar("platform", 10).nullable()
    /** Position in the channel's video list (0 = newest) */
    val uploadOrder = integer("upload_order").nullable()
    val descriptionFetched = bool("description_fetched").default(false)
    val matchedKey = varchar("matched_key", 500).nullable()
    override val primaryKey = PrimaryKey(youtubeId)
}

object ArchiveSyncStateTable : Table("archive_sync_state") {
    val archiveSource = varchar("source", 50)
    val name = varchar("name", 100)
    val value = varchar("value", 2000)
    override val primaryKey = PrimaryKey(archiveSource, name)
}
