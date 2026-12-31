package com.chrupipe.features.podcast

import org.jetbrains.exposed.sql.Table
import org.jetbrains.exposed.sql.javatime.date
import org.jetbrains.exposed.sql.javatime.datetime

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
