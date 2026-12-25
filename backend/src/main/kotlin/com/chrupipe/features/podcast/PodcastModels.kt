package com.chrupipe.features.podcast

import kotlinx.serialization.Serializable

/** A show in the shared catalog */
@Serializable
data class PodcastShowModel(
    val id: Int,
    val sourceType: String,
    val sourceId: String,
    val title: String,
    val publisher: String,
    val publisherId: String,
    val description: String,
    val thumbnailUrl: String,
    val episodeCount: Int? = null,
    val flaggedPodcast: Boolean,
)

@Serializable
data class PodcastSearchResponse(
    val query: String,
    /** Only results YouTube explicitly flagged as podcasts, as parsed by the server */
    val results: List<PodcastShowModel>,
    /** Pass back as ?cursor= for the next page; null at the end */
    val nextCursor: String? = null,
)

/** What a pasted link points at. Nothing is saved or subscribed. */
@Serializable
data class PodcastResolveResponse(
    val sourceType: String,
    val sourceId: String,
    val title: String,
    val publisher: String,
    val publisherId: String,
    val description: String,
    val thumbnailUrl: String,
    val episodeCount: Int? = null,
    /** YouTube's podcast-page evidence: true, false, or null when it gave none. Evidence only, not a gate. */
    val isPodcastShowPage: Boolean? = null,
    /** Set when this show is already in the shared catalog */
    val catalogId: Int? = null,
)

/** An error with a machine-readable code (the app shows `error`, code decides what to do) */
@Serializable
data class PodcastApiError(
    val error: String,
    val code: String? = null,
    /** stale_cursor: the list's current generation */
    val generation: Int? = null,
    /** Back off for this many seconds before asking again */
    val retryAfterSeconds: Int? = null,
    /** needs_override: YouTube's podcast-page evidence for the link (false) */
    val evidence: Boolean? = null,
    /** stale_epoch: the gate's current epoch; the stale request changed nothing */
    val epoch: String? = null,
    /** tombstone_limit and the other caps: the limit that was hit */
    val limit: Int? = null,
)

/** How a show's episode refresh is going. Freshness of the episodes is `lastRefreshedAt`. */
@Serializable
data class PodcastRefreshInfo(
    /** Outcome of the last attempt: never | complete | limited | partial | failed */
    val status: String,
    /** The last COMPLETE refresh (a limited or partial one doesn't count) */
    val lastRefreshedAt: String? = null,
    val lastAttemptAt: String? = null,
    val nextRefreshAt: String? = null,
    /** Short reason code for a limited, partial or failed attempt */
    val error: String? = null,
    /** A refresh of this show is running right now */
    val refreshing: Boolean = false,
    /** A refresh is waiting in line */
    val queued: Boolean = false,
)

@Serializable
data class PodcastSubscriptionModel(
    val showId: Int,
    val show: PodcastShowModel,
    /** "automatic" (from a flagged catalog show) or "manual" (by link) */
    val addedVia: String,
    val subscribedAt: String,
    val refresh: PodcastRefreshInfo,
)

@Serializable
data class PodcastSubscriptionList(val subscriptions: List<PodcastSubscriptionModel>)

/** Exactly one of [showId], [url] or [indexId] */
@Serializable
data class PodcastSubscribeRequest(
    val showId: Int? = null,
    val url: String? = null,
    /** Subscribe by link even though YouTube says the link is not a podcast show page */
    val override: Boolean = false,
    /** A show of the public podcast list, by its id there */
    val indexId: Long? = null,
)

@Serializable
data class PodcastEpisodeModel(
    val videoId: String,
    val title: String,
    val durationSeconds: Long? = null,
    val thumbnailUrl: String = "",
    /** Ordering key: lower comes first. Null until a complete refresh has placed the episode. Not a count or an index. */
    val position: Int? = null,
    /** With include=all: "listed" or "missing" (an episode that stayed missing for several complete refreshes) */
    val status: String? = null,
    /**
     * When this server first saw the episode in the show's list (ISO local time). NOT a publication date (YouTube's
     * list gives none) and not "new for you": compare with the follow's `subscribedAt` for that. Null for episodes
     * that were already known before this field existed.
     */
    val firstSeenAt: String? = null,
    /** Approximate publish date (ISO yyyy-MM-dd) from YouTube's relative text; null when it couldn't be read */
    val publishedAt: String? = null,
    /** day | week | month | year: how exact [publishedAt] is */
    val publishedPrecision: String? = null,
    /** Plain text, filled in by the server after a refresh; null until then. Never rendered as HTML. */
    val description: String? = null,
    /** The episode's text in the show's own feed (plain text); null when it has no feed or no match, "" when it has no text there */
    val feedDescription: String? = null,
    /** The YouTube video to play; null for an episode that is only in the show's feed */
    val youtubeId: String? = null,
    /** "youtube", or "publisher" when only the publisher's own audio exists (show it as such) */
    val audioSource: String = "youtube",
)

/** An episode of a followed show, as Music Home lists it */
@Serializable
data class PodcastFollowedEpisode(val showId: Int, val episode: PodcastEpisodeModel)

@Serializable
data class PodcastFollowedEpisodes(val episodes: List<PodcastFollowedEpisode>)

@Serializable
data class PodcastEpisodeListResponse(
    val showId: Int,
    /** Changes whenever the list's membership or order does; the cursor belongs to one generation */
    val generation: Int,
    val episodes: List<PodcastEpisodeModel>,
    /** Pass back as ?cursor= for the next page; null at the end */
    val nextCursor: String? = null,
)

@Serializable
data class PodcastRefreshResponse(
    /** queued | refreshing | cooling_down */
    val status: String,
    /** cooling_down: when YouTube may be asked again */
    val notBefore: String? = null,
)

// ── User state (M5.1c) ────────────────────────────────────────────────────────

/** One episode's progress. `at` is the device's clock in ms and decides last-writer-wins. */
@Serializable
data class PodcastProgressItem(
    val videoId: String,
    val position: Double,
    val duration: Double = 0.0,
    val done: Boolean = false,
    val at: Long,
    /** The reset token this device last saw for the episode (null: none). A mismatch means the episode was reset since. */
    val resetToken: String? = null,
)

@Serializable
data class PodcastProgressPage(
    val epoch: String,
    val items: List<PodcastProgressItem>,
    val nextCursor: String? = null,
)

@Serializable
data class PodcastProgressPutRequest(val epoch: String, val items: List<PodcastProgressItem>)

/** Per item: applied | ignored (the server has a newer one: `current`) | stale (reset since: `resetToken` is the current one) | unknown_episode | limit */
@Serializable
data class PodcastItemResult(
    val videoId: String,
    val status: String,
    val resetToken: String? = null,
    val current: PodcastProgressItem? = null,
)

@Serializable
data class PodcastSyncResponse(val epoch: String, val results: List<PodcastItemResult>)

@Serializable
data class PodcastResetRequest(val epoch: String, val videoIds: List<String>)

@Serializable
data class PodcastEpochResponse(val epoch: String)

@Serializable
data class PodcastHistoryItem(val videoId: String, val at: Long)

@Serializable
data class PodcastHistoryEntry(
    val videoId: String,
    val at: Long,
    val title: String,
    val durationSeconds: Long? = null,
    val thumbnailUrl: String = "",
    val youtubeId: String? = null,
    val audioSource: String = "youtube",
)

@Serializable
data class PodcastHistoryPage(val epoch: String, val items: List<PodcastHistoryEntry>, val nextCursor: String? = null)

@Serializable
data class PodcastHistoryPutRequest(val epoch: String, val items: List<PodcastHistoryItem>)

@Serializable
data class PodcastSavedEntry(
    val videoId: String,
    val savedAt: Long,
    val title: String,
    val durationSeconds: Long? = null,
    val thumbnailUrl: String = "",
    val youtubeId: String? = null,
    val audioSource: String = "youtube",
)

@Serializable
data class PodcastSavedPage(val items: List<PodcastSavedEntry>, val nextCursor: String? = null)

/** A reset: the episode's current token and when (server clock, ms) */
@Serializable
data class PodcastResetItem(val videoId: String, val token: String, val resetAt: Long)

@Serializable
data class PodcastSavedItem(val videoId: String, val savedAt: Long)

/**
 * A followed show in a backup. A show of the public list (podcast_feed) is restored from the server's own
 * copy of that list by [sourceId]; the file never names a feed address.
 */
@Serializable
data class PodcastFollowItem(
    val sourceType: String,
    val sourceId: String,
    val title: String = "",
    val publisher: String = "",
    val thumbnailUrl: String = "",
    val addedVia: String = "manual",
    val subscribedAt: String? = null,
)

/**
 * The podcast section of the data export / import. Every field has a default so older and partial files import.
 * `lineage`, the generations and the epochs let an import tell its own state from an old backup of it.
 */
@Serializable
data class PodcastStateExport(
    val lineage: String? = null,
    val progressGen: Int? = null,
    val progressEpoch: String? = null,
    val historyGen: Int? = null,
    val historyEpoch: String? = null,
    val progress: List<PodcastProgressItem> = emptyList(),
    val resets: List<PodcastResetItem> = emptyList(),
    val saved: List<PodcastSavedItem> = emptyList(),
    val history: List<PodcastHistoryItem> = emptyList(),
    val follows: List<PodcastFollowItem> = emptyList(),
)

@Serializable
data class PodcastImportSummary(
    val progressApplied: Int = 0,
    val progressIgnored: Int = 0,
    val progressRejectedStale: Int = 0,
    val resetsApplied: Int = 0,
    val savedAdded: Int = 0,
    val historyApplied: Int = 0,
    val historyIgnored: Int = 0,
    val skippedUnknownEpisode: Int = 0,
    /** Sections an older backup of this same profile was refused for: "progress", "history" */
    val staleSections: List<String> = emptyList(),
    val followsAdded: Int = 0,
    /** Follows this server can't restore (yet): a show missing from its copy of the public list, or an unusable entry */
    val followsSkipped: Int = 0,
)

/** A show of the public podcast list (Podcast Index). [indexId] is its id there. */
@Serializable
data class PodcastDirectoryShow(
    val indexId: Long,
    val title: String,
    val publisher: String,
    val appleId: Long? = null,
    val artworkUrl: String? = null,
    val language: String? = null,
    val episodeCount: Int,
    val newestEpisodeAt: String? = null,
    /** The YouTube playlist the server has matched with this show, once somebody followed it */
    val youtubePlaylistId: String? = null,
)

/** [available] is false until the server has its copy of the list */
@Serializable
data class PodcastDirectorySearchResponse(val available: Boolean, val results: List<PodcastDirectoryShow>)
