package com.chrupipe.features.podcast.source

/** Where a catalog show comes from. Together with the id it is the show's identity. */
object SourceType {
    /** A YouTube playlist (podcast shows are playlists); the id is the playlist id, e.g. "PLabc…" */
    const val YT_PLAYLIST = "yt_playlist"

    /** A YouTube channel treated as a show; the id is the channel id, "UC…" */
    const val YT_CHANNEL = "yt_channel"

    /** A show of the public podcast list; the id is its id there. Its episodes come from its feed and from YouTube. */
    const val PODCAST_FEED = "podcast_feed"
}

/** A show's identity: never its title or uploader name */
data class ShowRef(val sourceType: String, val sourceId: String)

/** What kind of search result a YouTube "lockup" is */
enum class LockupType {
    /** Explicitly flagged by YouTube (LOCKUP_CONTENT_TYPE_PODCAST): the only type automatic discovery accepts */
    PODCAST,
    /** LOCKUP_CONTENT_TYPE_SHOW: may be added by link, never discovered automatically */
    SHOW,
    PLAYLIST,
    VIDEO,
    /** Any other or missing content type */
    UNKNOWN,
}

/** One search result as the server parsed it */
data class ParsedLockup(
    val type: LockupType,
    /** The raw content type string from YouTube (null if missing) */
    val contentType: String?,
    /** Playlist id for PODCAST/SHOW/PLAYLIST, video id for VIDEO */
    val id: String,
    val title: String,
    val publisher: String,
    val publisherId: String,
    val description: String,
    val thumbnailUrl: String,
    val episodeCount: Int?,
)

data class ParsedSearchPage(
    val lockups: List<ParsedLockup>,
    /** Opaque token for the next page, or null at the end */
    val nextCursor: String?,
    /** Results that were dropped because they were unusable (no id, bad id, no title) */
    val discarded: Int = 0,
    /** True when the response wasn't a JSON object at all, or was an error reply */
    val malformed: Boolean = false,
) {
    /** The only results that may enter automatic podcast discovery */
    val podcasts: List<ParsedLockup> get() = lockups.filter { it.type == LockupType.PODCAST }
}

/** A show page (playlist or channel) as the server parsed it */
data class ParsedShow(
    val ref: ShowRef,
    val title: String,
    val publisher: String,
    val publisherId: String,
    val description: String,
    val thumbnailUrl: String,
    val episodeCount: Int?,
    /**
     * YouTube's own `is_podcast_show_page` evidence for a playlist page:
     * true = flagged, false = not flagged, null = no evidence (channels, missing field).
     * Evidence only: manual addition is allowed either way.
     */
    val isPodcastShowPage: Boolean?,
)

/** One episode row of a show page, as the server parsed it. */
data class ParsedEpisode(
    val videoId: String,
    val title: String,
    val durationSeconds: Long?,
    val thumbnailUrl: String,
    /**
     * YouTube's position number for the row in the view that was fetched. Only used to
     * check that pages follow each other; it is NOT a stable position (it restarts at 0 in
     * every view) and is never stored.
     */
    val sourceIndex: Int,
    /** The relative publish text YouTube showed ("2 days ago"), or null. Turned into an approximate date by [RelativeDate]; never stored as text. */
    val publishedText: String? = null,
)

/** One page of a show's episode list (the first page, or a continuation) */
data class ParsedEpisodePage(
    val episodes: List<ParsedEpisode>,
    /** Token for the next page; null only when the page carried no continuation item at all */
    val nextCursor: String?,
    /** The reply says unavailable videos are hidden from this list */
    val unavailableAlert: Boolean,
    /** Rows (lockups) examined, including ones that were unusable */
    val rowsSeen: Int,
    /** Rows seen but not usable (not a video, bad id, no title, no index) */
    val discardedRows: Int,
    /** Source index of every row that had one, in order, including rows that were discarded */
    val indexes: List<Int>,
    /** Rows with no source index at all (pagination can't be checked across them) */
    val rowsWithoutIndex: Int,
    /** The reply wasn't understood: unknown shape, an unreadable or repeated continuation item, too many rows */
    val malformed: Boolean,
    /** Continuation replies only: YouTube's `targetId`. Informational: its meaning is not verified, so it is never used to accept or reject. */
    val targetId: String?,
    /** First page only: the show header, when it could be read */
    val show: ParsedShow? = null,
    /** Rows left out on purpose because they are YouTube Shorts. Not "discarded": a refresh that only skipped Shorts is still complete. */
    val shortsSkipped: Int = 0,
)

/** What a handle lookup answered */
sealed interface ResolveUrlResult {
    data class Channel(val id: String) : ResolveUrlResult
    /** A readable answer that doesn't point at a channel */
    data object NotAChannel : ResolveUrlResult
    /** Not a readable answer at all */
    data object Malformed : ResolveUrlResult
}

/** The network or the other side failed (not "nothing found") */
class PodcastSourceException(
    message: String,
    cause: Throwable? = null,
    /** The HTTP status the other side answered with, when it did answer */
    val httpStatus: Int? = null,
    /** The start of the reply body of a non-2xx answer, for telling errors apart */
    val body: String? = null,
    /** The request ran out of time (headers or body) */
    val timedOut: Boolean = false,
    /** The reply was larger than the limit for this request */
    val tooLarge: Boolean = false,
    /** The 429 behind this was already given to the shared gate (by the transport); callers must not count it again */
    val rateLimitNoted: Boolean = false,
    /** This one video's reply couldn't be read (removed, login wall); others may well work */
    val unreadable: Boolean = false,
) : Exception(message, cause)

/** A feed episode's id starts with this; every YouTube route refuses it (not 11 characters) */
const val FEED_ID_PREFIX = "rss_"

/** An 11-character video id may start alike, so the length counts too */
internal fun isFeedId(episodeId: String) = episodeId.startsWith(FEED_ID_PREFIX) && episodeId.length > 11

internal fun youtubeIdOf(episodeId: String, linked: String?): String? =
    if (isFeedId(episodeId)) linked else episodeId

internal fun audioSourceOf(episodeId: String, linked: String?): String =
    if (youtubeIdOf(episodeId, linked) == null) "publisher" else "youtube"

data class EpisodeDetails(val description: String?, val publishedOn: java.time.LocalDate?)

/** A place podcasts can be searched and looked up. Everything raw about it stays behind this. */
interface PodcastSource {
    /** One page of podcast search results. [cursor] is a token from an earlier page. */
    suspend fun search(query: String, cursor: String?): ParsedSearchPage

    /**
     * The show behind a supported link, or null when the other side established
     * that there is none. Anything unclear (errors, unexpected replies) throws
     * [PodcastSourceException] instead.
     */
    suspend fun resolve(target: PodcastUrlTarget): ParsedShow?

    /**
     * One page of a show's episodes: the first page when [cursor] is null, else the page
     * [cursor] points at. Only playlist shows are supported. Failures throw
     * [PodcastSourceException]; a reply that is readable but wrong is a
     * [ParsedEpisodePage] with `malformed` set.
     */
    suspend fun episodePage(ref: ShowRef, cursor: String?, timeoutMs: Long = DEFAULT_REQUEST_TIMEOUT_MS): ParsedEpisodePage =
        throw PodcastSourceException("This source doesn't list episodes")

    /**
     * The episode's description (YouTube's `shortDescription`), or null when it has none or the reply was unreadable.
     * Failures throw [PodcastSourceException].
     */
    suspend fun episodeDescription(videoId: String, timeoutMs: Long = DEFAULT_REQUEST_TIMEOUT_MS): String? =
        throw PodcastSourceException("This source doesn't give descriptions")

    /** The description and the publish date, from one request. Failures throw, like [episodeDescription]. */
    suspend fun episodeDetails(videoId: String, timeoutMs: Long = DEFAULT_REQUEST_TIMEOUT_MS): EpisodeDetails =
        EpisodeDetails(episodeDescription(videoId, timeoutMs), null)

    companion object {
        const val DEFAULT_REQUEST_TIMEOUT_MS = 20_000L
    }
}

/**
 * Test seam for routes: tests put a fake here; production leaves it null and
 * gets the real YouTube source.
 */
object PodcastSources {
    @Volatile
    var override: PodcastSource? = null
    private val real: PodcastSource by lazy { YouTubePodcastSource() }
    fun current(): PodcastSource = override ?: real
}
