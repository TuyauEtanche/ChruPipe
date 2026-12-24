package com.chrupipe.features.archive.sync

/** One file from a streamer's external archive, as listed by the archive itself */
data class ArchiveVodRaw(
    val key: String,
    val sizeBytes: Long,
    val name: String,
    /** Stream start (unix seconds); null when the archive doesn't know it */
    val unix: Long?,
    val type: String,
    /** Release time of the file (the directory index's Modified column), epoch ms; null when unknown */
    val modifiedAt: Long? = null,
)

/** Result of reading an archive's index page */
data class ArchiveCatalogue(
    val vods: List<ArchiveVodRaw>,
    /** Key behind the page's "Latest VOD" link, if any (may be missing from [vods]) */
    val latestKey: String?,
)

data class SignedUrl(val url: String, val expiresAtMs: Long)

/** Title info for a stream from outside the archive (Kick, YouTube) */
data class VodMetadata(
    val externalId: String,
    val title: String,
    val originalTitle: String? = null,
    /** Stream start (unix seconds) when known */
    val startUnix: Long? = null,
    /** yyyy-mm-dd when only a date is known */
    val date: String? = null,
    val durationSec: Long? = null,
    /** kick / twitch / both */
    val platform: String? = null,
    /** Position in the source's list (0 = newest), when it has one */
    val order: Int? = null,
    /** The upload's full description text (YouTube), kept so parsing can change without fetching again */
    val description: String? = null,
    /** Exact publish time (unix seconds), YouTube uploads only */
    val publishedAt: Long? = null,
    /** Where [date] was read from: description / title */
    val dateSource: String? = null,
)

interface ArchiveSource {
    val id: String
    val displayName: String
    val avatarUrl: String
    val metadataSources: List<MetadataSource> get() = emptyList()
    /** The fan YouTube channel, for the one-time backfill */
    val youtubeChannelId: String? get() = null

    /** One request */
    suspend fun fetchCatalogue(): ArchiveCatalogue

    /** Month folders of the archive's directory index ("dec_2026"); empty when the archive has none. One request. */
    suspend fun listMonthFolders(): List<String> = emptyList()

    /** Every file of one month folder, with release time. One request. */
    suspend fun fetchMonth(folder: String): List<ArchiveVodRaw> = emptyList()

    /** Permanent, unsigned link to the file for sharing (null when the archive has none). No request. */
    fun publicUrl(key: String): String? = null

    /** One request, only when someone plays a file */
    suspend fun resolvePlayUrl(key: String): SignedUrl
}

interface MetadataSource {
    /** "kick" or "youtube"; matches the archive_sync_state entries */
    val name: String
    suspend fun fetchRecent(): List<VodMetadata>
}

/** All known streamers. Adding one = implement [ArchiveSource] and list it here. */
object ArchiveSources {
    /** Settable so tests can plug in a fake source */
    @Volatile var all: List<ArchiveSource> = listOf(WubbyArchiveSource())
    fun get(id: String): ArchiveSource? = all.firstOrNull { it.id == id }
}
