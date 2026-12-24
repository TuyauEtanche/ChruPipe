package com.chrupipe.database.tables

import org.jetbrains.exposed.sql.Table
import org.jetbrains.exposed.sql.javatime.date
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

// ─────────────────────────────────────────────
// Streamer VOD archives (external archives, e.g. archive.wubby.tv)
// ─────────────────────────────────────────────

object ArchiveVodsTable : Table("archive_vods") {
    val id = integer("id").autoIncrement()
    val archiveSource = varchar("source", 50)
    val key = varchar("key", 500)
    val archiveName = varchar("archive_name", 500).default("")
    val streamStartUnix = long("stream_start_unix").nullable()
    /** Part number from the file name (`_000` = 0); null for keys that don't follow the pattern */
    val part = integer("part").nullable()
    /** Real length of the file from its mvhd box, ms. Never changes, so it is read once. */
    val fileDurationMs = long("file_duration_ms").nullable()
    /** Release time from the directory index's Modified column, epoch ms */
    val modifiedAt = long("modified_at").nullable()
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
    /** The upload's full description as fetched (kept so date parsing can change without fetching again) */
    val description = text("description").nullable()
    /** Exact publish time, unix seconds */
    val publishedAt = long("published_at").nullable()
    /** The description can never be read (age-restricted, blocked) */
    val unreadable = bool("unreadable").default(false)
    /** Length of the upload in seconds (from the channel listing); null = not listed with one yet */
    val durationSec = long("duration_sec").nullable()
    val matchedKey = varchar("matched_key", 500).nullable()
    /** Where [streamDate] was read from: description / title. Null with a date = unknown origin (never trusted). */
    val dateSource = varchar("date_source", 12).nullable()
    /** How the link in [matchedKey] was made: title / duration / title+duration / parts+duration / parts+title */
    val matchMethod = varchar("match_method", 16).nullable()
    val matchScore = double("match_score").nullable()
    override val primaryKey = PrimaryKey(youtubeId)
}

object ArchiveSyncStateTable : Table("archive_sync_state") {
    val archiveSource = varchar("source", 50)
    val name = varchar("name", 100)
    val value = varchar("value", 2000)
    override val primaryKey = PrimaryKey(archiveSource, name)
}

/**
 * Podcast shows known to the server, shared by every profile (public YouTube
 * metadata only; nothing about who follows what). A show is identified by
 * where it comes from, never by its title or publisher.
 */
object PodcastShowsTable : Table("podcast_shows") {
    val id = integer("id").autoIncrement()
    val sourceType = varchar("source_type", 32)
    val sourceId = varchar("source_id", 100)
    val title = varchar("title", 500)
    val publisher = varchar("publisher", 500).default("")
    val publisherId = varchar("publisher_id", 100).default("")
    val description = varchar("description", 2000).default("")
    val thumbnailUrl = varchar("thumbnail_url", 2000).default("")
    val episodeCount = integer("episode_count").nullable()
    // True once YouTube itself flagged this show as a podcast in a search the server parsed
    val flaggedPodcast = bool("flagged_podcast").default(false)
    val firstSeenAt = datetime("first_seen_at")
    val updatedAt = datetime("updated_at")
    // Refresh state (M5.1b). `refresh_status` describes the last attempt; how fresh
    // the episodes are is `last_refreshed_at`, which only a COMPLETE refresh sets.
    val refreshStatus = varchar("refresh_status", 16).default("never")
    val lastRefreshedAt = datetime("last_refreshed_at").nullable()
    val lastAttemptAt = datetime("last_attempt_at").nullable()
    val refreshFailures = integer("refresh_failures").default(0)
    val nextRefreshAt = datetime("next_refresh_at").nullable()
    val refreshError = varchar("refresh_error", 64).nullable()
    // Bumped, in the same transaction as the change, whenever the episode list's
    // membership, visibility or order changes (never for metadata or last-seen updates)
    val episodeGeneration = integer("episode_generation").default(0)
    // Whether `position` 0 is the NEWEST episode (YouTube lists some shows newest first, some oldest first). Worked out
    // from the episodes' publish dates at each complete refresh; NULL = not known yet (treated as oldest first).
    val positionsNewestFirst = bool("positions_newest_first").nullable()
    // The show's own RSS feed, learned from Apple's directory (NULL = not found), and when that was last looked up
    val feedUrl = varchar("feed_url", 1000).nullable()
    val feedLookupAt = datetime("feed_lookup_at").nullable()
    // Feed-backed shows (#157). `feed_mode`: NULL = the YouTube list only; "pending" = the YouTube list is still served
    // while its videos get exact dates; "active" = the list is the feed's episodes and the YouTube videos, paired.
    val feedMode = varchar("feed_mode", 8).nullable()
    val youtubePlaylistId = varchar("youtube_playlist_id", 100).nullable()
    val youtubeLookupAt = datetime("youtube_lookup_at").nullable()
    override val primaryKey = PrimaryKey(id)
    init { uniqueIndex("podcast_shows_source_unique", sourceType, sourceId) }
}

/** Episodes, identified by their YouTube video id */
object PodcastEpisodesTable : Table("podcast_episodes") {
    val id = integer("id").autoIncrement()
    val videoId = varchar("video_id", 32).uniqueIndex("podcast_episodes_video_unique")
    val title = varchar("title", 500)
    val durationSeconds = long("duration_seconds").nullable()
    val thumbnailUrl = varchar("thumbnail_url", 2000).default("")
    // Filled by the server only (a `player` request after a refresh); plain text, never HTML
    val description = varchar("description", 2000).nullable()
    // From the show's feed (#157). `youtube_video_id` is set only on a feed episode ("rss_…" id) that turned up on YouTube.
    val youtubeVideoId = varchar("youtube_video_id", 32).nullable()
    val audioUrl = varchar("audio_url", 2000).nullable()
    val audioType = varchar("audio_type", 100).nullable()
    val createdAt = datetime("created_at")
    val updatedAt = datetime("updated_at")
    override val primaryKey = PrimaryKey(id)
}

/** Which episodes belong to which show (kept apart from both) */
object PodcastShowEpisodesTable : Table("podcast_show_episodes") {
    val id = integer("id").autoIncrement()
    val showId = integer("show_id").references(PodcastShowsTable.id).index()
    val videoId = varchar("video_id", 32).index()
    // Only a COMPLETE refresh writes positions; other refreshes add rows with NULL
    // (listed after positioned ones, oldest row first)
    val position = integer("position").nullable()
    val lastSeenAt = datetime("last_seen_at").nullable()
    val missedRefreshes = integer("missed_refreshes").default(0)
    // Set by a COMPLETE refresh once an episode stayed missing long enough; cleared when seen again
    val hidden = bool("hidden").default(false)
    // When THIS SERVER first saw the episode in this show's list (M5.1c, O5). Not a publication date: YouTube's
    // list gives none. NULL for rows that existed before the column was added (their first sighting is unknown).
    val firstSeenAt = datetime("first_seen_at").nullable()
    // Approximate publish date worked out from YouTube's relative text ("2 days ago") the first time it was seen;
    // `published_precision` is day | week | month | year. Only replaced by a strictly finer value.
    val publishedAt = date("published_at").nullable()
    val publishedPrecision = varchar("published_precision", 8).nullable()
    // True once `published_at` is YouTube's own publish date (or YouTube answered that there is none)
    val dateExact = bool("date_exact").default(false)
    // The show's feed item behind this episode (#157). Per show: one video can be in two shows' feeds.
    val feedGuid = varchar("feed_guid", 500).nullable()
    // The item's own title and date, so an item whose guid changed is still recognised
    val feedTitle = varchar("feed_title", 500).nullable()
    val feedDate = date("feed_date").nullable()
    // The episode's text in the show's own feed; plain text, never HTML. NULL = not matched yet, "" = matched, no text.
    val feedDescription = varchar("feed_description", 2000).nullable()
    override val primaryKey = PrimaryKey(id)
    init { uniqueIndex("podcast_show_episodes_unique", showId, videoId) }
}

/** Which podcast shows a profile follows. Origin (`added_via`) belongs here, never on the shared show. */
object PodcastSubscriptionsTable : Table("podcast_subscriptions") {
    val id = integer("id").autoIncrement()
    val userId = integer("user_id").index()
    val showId = integer("show_id").references(PodcastShowsTable.id).index()
    /** "automatic" (picked from a flagged catalog show) or "manual" (added by link) */
    val addedVia = varchar("added_via", 16)
    val subscribedAt = datetime("subscribed_at")
    override val primaryKey = PrimaryKey(id)
    init { uniqueIndex("podcast_subscriptions_user_show_unique", userId, showId) }
}

// ── Podcast user state (M5.1c, design D9) ─────────────────────────────────────

/**
 * One row per profile: the synchronization gates. Progress and history have independent epochs (random tokens,
 * rotated by "clear all") and generation counters (monotonic, lets an import tell an OLD backup from a current one).
 * `lineage` is random and fixed for the profile's life; it names "this profile on this server" in exports.
 */
object PodcastUserStateTable : Table("podcast_user_state") {
    val userId = integer("user_id")
    val lineage = varchar("lineage", 32)
    val progressEpoch = varchar("progress_epoch", 32)
    val progressGen = integer("progress_gen").default(0)
    val historyEpoch = varchar("history_epoch", 32)
    val historyGen = integer("history_gen").default(0)
    override val primaryKey = PrimaryKey(userId)
}

/** Listening progress per profile and episode. `client_at` (ms) is the last-writer-wins clock, set by the device. */
object PodcastProgressTable : Table("podcast_progress") {
    val id = integer("id").autoIncrement()
    val userId = integer("user_id").index()
    val videoId = varchar("video_id", 32)
    val positionS = double("position_s")
    val durationS = double("duration_s")
    val done = bool("done").default(false)
    val clientAt = long("client_at")
    override val primaryKey = PrimaryKey(id)
    init { uniqueIndex("podcast_progress_user_video_unique", userId, videoId) }
}

/** Per-episode reset protection: progress for the episode is accepted only while it carries this token (max 50,000 per profile) */
object PodcastResetTombstonesTable : Table("podcast_reset_tombstones") {
    val id = integer("id").autoIncrement()
    val userId = integer("user_id").index()
    val videoId = varchar("video_id", 32)
    val token = varchar("token", 32)
    val resetAt = long("reset_at")
    override val primaryKey = PrimaryKey(id)
    init { uniqueIndex("podcast_tombstones_user_video_unique", userId, videoId) }
}

object PodcastSavedTable : Table("podcast_saved") {
    val id = integer("id").autoIncrement()
    val userId = integer("user_id").index()
    val videoId = varchar("video_id", 32)
    val savedAt = long("saved_at")
    override val primaryKey = PrimaryKey(id)
    init { uniqueIndex("podcast_saved_user_video_unique", userId, videoId) }
}

/** One row per profile and episode: when it was last listened to (ms, last-writer-wins) */
object PodcastHistoryTable : Table("podcast_history") {
    val id = integer("id").autoIncrement()
    val userId = integer("user_id").index()
    val videoId = varchar("video_id", 32)
    val listenedAt = long("listened_at")
    override val primaryKey = PrimaryKey(id)
    init { uniqueIndex("podcast_history_user_video_unique", userId, videoId) }
}
