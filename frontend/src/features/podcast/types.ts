// ── Podcasts (M5.2a). Server models: backend/.../features/podcast/PodcastModels.kt ──

/** A show in the shared catalog */
export interface PodcastShow {
  id: number
  sourceType: string
  sourceId: string
  title: string
  publisher: string
  publisherId: string
  description: string
  thumbnailUrl: string
  episodeCount?: number | null
  flaggedPodcast: boolean
}

/** What a pasted link points at; nothing is saved or followed */
export interface PodcastResolved {
  sourceType: string
  sourceId: string
  title: string
  publisher: string
  publisherId: string
  description: string
  thumbnailUrl: string
  episodeCount?: number | null
  isPodcastShowPage?: boolean | null
  /** Set when the show is already in the catalog */
  catalogId?: number | null
}

export interface PodcastRefreshInfo {
  status: string
  lastRefreshedAt?: string | null
  lastAttemptAt?: string | null
  nextRefreshAt?: string | null
  error?: string | null
  refreshing: boolean
  queued: boolean
}

export interface PodcastSubscription {
  showId: number
  show: PodcastShow
  addedVia: string
  subscribedAt: string
  refresh: PodcastRefreshInfo
}

export interface PodcastEpisode {
  videoId: string
  title: string
  durationSeconds?: number | null
  thumbnailUrl: string
  position?: number | null
  status?: string | null
  firstSeenAt?: string | null
  /** Approximate publish date (yyyy-MM-dd) the server worked out from YouTube's relative text */
  publishedAt?: string | null
  /** day | week | month | year */
  publishedPrecision?: string | null
  /** Plain text, filled in by the server after a refresh (never HTML) */
  description?: string | null
  /** The text in the show's own podcast feed (plain text): null without a feed or a match, '' when it has none there */
  feedDescription?: string | null
  /** The YouTube video (null: none). `videoId` is only the episode's identity */
  youtubeId?: string | null
  audioSource?: 'youtube' | 'publisher'
}

/** A show of the public podcast list the server keeps a copy of */
export interface PodcastDirectoryShow {
  indexId: number
  title: string
  publisher: string
  artworkUrl?: string | null
  episodeCount: number
  /** The YouTube playlist the server has matched with this show */
  youtubePlaylistId?: string | null
}

/** An episode of a followed show, as Music Home lists it */
export interface PodcastFollowedEpisode {
  showId: number
  episode: PodcastEpisode
}

export interface PodcastEpisodePage {
  showId: number
  generation: number
  episodes: PodcastEpisode[]
  nextCursor?: string | null
}
