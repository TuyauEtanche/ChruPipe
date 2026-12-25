package com.chrupipe.features.downloads

import org.jetbrains.exposed.sql.Table
import org.jetbrains.exposed.sql.javatime.datetime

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
