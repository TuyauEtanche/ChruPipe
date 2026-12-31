package com.chrupipe.features.archive

import com.chrupipe.models.VideoModel
import kotlinx.serialization.Serializable

// ─────────────────────────────────────────────
// Streamer VOD archives
// ─────────────────────────────────────────────

@Serializable
data class ArchiveSourceModel(
    val id: String,
    val displayName: String,
    val avatarUrl: String,
    val vodCount: Int,
    val latestDate: String? = null,
    /** Uploads dated but without an archive file (shown with a "Not on archive" tag); non-zero = catalogue or matching needs attention */
    val notOnArchive: Int = 0
)

/** A VOD as a normal video card plus the archive-only details */
@Serializable
data class ArchiveVodModel(
    val video: VideoModel,
    val key: String = "",
    val originalTitle: String? = null,
    val platform: String? = null,
    val sizeBytes: Long = 0,
    val youtubeUrl: String? = null,
    /** True only for a YouTube upload with no archive file: the card opens YouTube. Everything else opens the archive file. */
    val notOnArchive: Boolean = false,
    /** Files stitched into this entry (1 = a normal file) */
    val parts: Int = 1
)

/** One file of a stitched entry: where it starts on the combined timeline and its permanent link */
@Serializable
data class ArchiveChainPartModel(val key: String, val offsetSec: Double, val durationSec: Double, val publicUrl: String? = null)

@Serializable
data class ArchivePlayModel(
    val url: String,
    val expiresAt: Long,
    val vod: ArchiveVodModel,
    val hlsUrl: String? = null,
    val publicUrl: String? = null,
    /** Set for a stitched entry: plays only as HLS; [url] is the first file's MP4 */
    val chain: List<ArchiveChainPartModel>? = null
)
