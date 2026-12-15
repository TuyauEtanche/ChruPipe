package com.chrupipe.models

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

/** Exactly one of [showId] or [url] */
@Serializable
data class PodcastSubscribeRequest(
    val showId: Int? = null,
    val url: String? = null,
    /** Subscribe by link even though YouTube says the link is not a podcast show page */
    val override: Boolean = false,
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
)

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
