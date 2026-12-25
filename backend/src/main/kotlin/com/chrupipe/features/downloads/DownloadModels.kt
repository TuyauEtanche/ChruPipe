package com.chrupipe.features.downloads

import kotlinx.serialization.Serializable

@Serializable
data class DownloadModel(
    val id: Int,
    val videoId: String,
    val title: String,
    val uploader: String,
    val thumbnailUrl: String,
    /** Server-side only: never sent to clients */
    @kotlinx.serialization.Transient val filePath: String = "",
    val fileSize: Long,
    val downloadedBytes: Long,
    val status: String,            // PENDING | DOWNLOADING | PAUSED | COMPLETED | FAILED
    val quality: String,
    val isAudioOnly: Boolean,
    val createdAt: String,
    val service: String = "youtube",
    // Server-side only: the stored choice of format/captions (selectors; signed links on old
    // records). Never sent to clients, which get [canRetry] and [hasSubtitles] instead.
    @kotlinx.serialization.Transient val streamUrl: String? = null,
    @kotlinx.serialization.Transient val audioStreamUrl: String? = null,
    @kotlinx.serialization.Transient val subtitleUrl: String? = null,
    val subtitleLanguage: String? = null,
    // Prepared only so a phone can save it (see DownloadRoutes); not listed on the Downloads page
    val forPhone: Boolean = false,
    /** It can be restarted (retried or resumed) from what is stored */
    val canRetry: Boolean = false,
    /** It was made with captions */
    val hasSubtitles: Boolean = false
)

@Serializable
data class StartDownloadRequest(
    val videoId: String,
    val title: String,
    val uploader: String,
    val thumbnailUrl: String,
    val streamUrl: String,
    val quality: String,
    val isAudioOnly: Boolean = false,
    val audioStreamUrl: String? = null,
    val subtitleUrl: String? = null,
    val subtitleLanguage: String? = null,
    val service: String = "youtube",
    // Make an MP4 (H.264 + AAC) for a phone to save, then delete it (see DownloadRoutes)
    val forPhone: Boolean = false
)

/** GET /downloads/usage */
@Serializable
data class DownloadUsage(val canDownload: Boolean, val usedBytes: Long, val quotaBytes: Long? = null)
