package com.chrupipe.features.archive

import org.jetbrains.exposed.sql.Table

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
