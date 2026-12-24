/**
 * client.ts
 *
 * All API calls to the ChruPipe Ktor backend.
 * Uses axios with a base URL of /api (proxied to localhost:8080 in dev,
 * and proxied by nginx in production Docker).
 *
 * Multi-service support: most YouTube-related functions accept an optional
 * `service` parameter (defaults to "youtube"). For non-YouTube content,
 * pass the full URL directly.
 */

import axios from 'axios'
import type {
  SearchModel, PopularPage, VideoModel, StreamModel, ChannelModel, ChannelVideosPage, ChannelPlaylistsPage, YoutubePlaylistPage,
  CommentsModel, HistoryModel, WatchlistModel, PlaylistModel, PlaylistMembership, HiddenVideo,
  PlaylistWithVideos, SubscriptionModel, DownloadModel, ServiceInfo,
  UserModel, AuthStatus, DownloadUsage,
  MusicSearchResult, MusicSearchType, MusicCollectionDetails, MusicTrack,
  ArchiveSourceModel, ArchiveVodModel, ArchivePlayModel,
  MusicArtistPage, MusicPlaylistSummary, MusicPlaylistDetails, FollowedArtist, MusicCollection, MusicArtist,
  PodcastDirectoryShow, PodcastShow, PodcastResolved, PodcastSubscription, PodcastEpisodePage,
} from '../types'

const api = axios.create({
  baseURL: '/api',
  timeout: 30000,
  // Required by the backend on every request that changes something; other
  // websites can't send it, which blocks cross-site request forgery
  headers: { 'X-Requested-With': 'ChruPipe' },
})

/** Fired when the API says the session is gone, so the app shows the sign-in screen */
export const SIGNED_OUT_EVENT = 'chrupipe:signed-out'

api.interceptors.response.use(
  response => response,
  error => {
    const url: string = error?.config?.url ?? ''
    if (error?.response?.status === 401 && !url.startsWith('/auth/')) {
      window.dispatchEvent(new Event(SIGNED_OUT_EVENT))
    }
    return Promise.reject(error)
  },
)

/** Said when ChruPipe can't be reached (no network, or the proxy in front of it answers 502/503/504) */
export const CANT_REACH_MESSAGE = "Can't reach StaveCast right now."

/** A message longer than this is a page or a dump, not something to show a person */
const MAX_ERROR_MESSAGE = 200

/** True when the request never got an answer from ChruPipe: no connection, or the proxy in front of it is down */
export function isUnreachable(error: unknown): boolean {
  const e = error as { response?: { status?: number }; code?: string; message?: string } | undefined
  if (!e || typeof e !== 'object') return false
  const status = e.response?.status
  if (status === 502 || status === 503 || status === 504) return true
  return !e.response && (e.code === 'ERR_NETWORK' || e.code === 'ECONNABORTED' || e.message === 'Network Error')
}

/**
 * The server's error message for a failed request, if it sent a short readable one. Never HTML or a long body (a proxy's
 * error page), and a request that couldn't reach ChruPipe says so in one line instead of the caller's fallback.
 */
export function apiErrorMessage(error: unknown, fallback = 'Something went wrong'): string {
  if (isUnreachable(error)) return CANT_REACH_MESSAGE
  const data = (error as { response?: { data?: unknown } })?.response?.data
  const usable = (text: unknown): text is string =>
    typeof text === 'string' && text.trim() !== '' && text.length <= MAX_ERROR_MESSAGE && !/^\s*</.test(text)
  if (data && typeof data === 'object' && 'error' in data && usable((data as { error: unknown }).error)) {
    return (data as { error: string }).error
  }
  if (usable(data)) return data
  return fallback
}

// ─────────────────────────────────────────────
// Profiles and sign-in
// ─────────────────────────────────────────────

export const profileApi = {
  /** Turns one of the optional sides on or off for the signed-in profile */
  setSide: (id: string, enabled: boolean) =>
    api.put<UserModel>(`/profile/sides/${encodeURIComponent(id)}`, { enabled }).then(r => r.data),
}

export const authApi = {
  status: () => api.get<AuthStatus>('/auth/status').then(r => r.data),
  setup: (username: string, password: string) =>
    api.post<UserModel>('/auth/setup', { username, password }).then(r => r.data),
  login: (username: string, password: string) =>
    api.post<UserModel>('/auth/login', { username, password }).then(r => r.data),
  logout: () => api.post('/auth/logout'),
  changePassword: (currentPassword: string, newPassword: string) =>
    api.post('/auth/password', { currentPassword, newPassword }),
}

export const usersApi = {
  getAll: () => api.get<UserModel[]>('/users').then(r => r.data),
  create: (user: { username: string; password: string; isAdmin?: boolean; canDownload?: boolean; downloadQuotaMb?: number | null }) =>
    api.post<UserModel>('/users', user).then(r => r.data),
  setDownloadAccess: (id: number, canDownload: boolean, downloadQuotaMb: number | null) =>
    api.put<UserModel>(`/users/${id}/downloads`, { canDownload, downloadQuotaMb }).then(r => r.data),
  setPassword: (id: number, password: string) => api.post(`/users/${id}/password`, { password }),
  delete: (id: number) => api.delete(`/users/${id}`),
}

type JsonEnvelope<T> = {
  schemaVersion: number
  type: string
  data: T[]
}

const normalizePayload = <T>(type: string, payload: T[] | JsonEnvelope<T>) =>
  Array.isArray(payload) ? { schemaVersion: 1, type, data: payload } : payload

// ─────────────────────────────────────────────
// Services — list supported platforms
// ─────────────────────────────────────────────

export const servicesApi = {
  /** Get all supported streaming services for the service selector UI */
  getAll: () =>
    api.get<ServiceInfo[]>('/services').then(r => r.data),
}

// ─────────────────────────────────────────────
// Extraction endpoints (NewPipeExtractor)
// ─────────────────────────────────────────────

export const extractorApi = {
  /**
   * Search on any supported service.
   * @param q Search query
   * @param service Service ID (default: "youtube")
   */
  search: (q: string, service = 'youtube') =>
    api.get<SearchModel>('/search', { params: { q, service } }).then(r => r.data),

  /** Autocomplete phrases for a half-typed search (empty list if the backend has none). */
  suggestions: (q: string, service = 'youtube', signal?: AbortSignal) =>
    api.get<string[]>('/search/suggestions', { params: { q, service }, signal }).then(r => r.data),

  /**
   * Get stream URLs for any content by its full URL.
   * Service is auto-detected from the URL on the backend.
   * @param url Full content URL (YouTube, SoundCloud, etc.)
   */
  getStream: (url: string) =>
    api.get<StreamModel>('/stream', { params: { url }, timeout: 120_000 }).then(r => r.data),

  /**
   * Get stream URLs for a YouTube video by ID (legacy shorthand).
   */
  getStreamById: (id: string, forMusic = false) =>
    api.get<StreamModel>(`/stream/${id}`, forMusic ? { params: { for: 'music' } } : undefined).then(r => r.data),

  /**
   * Get channel/artist info by full URL.
   */
  getChannel: (url: string) =>
    api.get<ChannelModel>('/channel', { params: { url } }).then(r => r.data),

  /** A page of a channel's Videos tab (or its Shorts / Live tab with `tab`); `page` is the previous page's nextPage token. 410 = token expired. */
  getChannelVideos: (url: string, page?: string, tab?: 'shorts' | 'livestreams') =>
    api.get<ChannelVideosPage>('/channel/videos', { params: { url, ...(page ? { page } : {}), ...(tab ? { tab } : {}) } }).then(r => r.data),

  /** A page of the channel's own YouTube playlists (empty when it has none) */
  getChannelPlaylists: (url: string, page?: string) =>
    api.get<ChannelPlaylistsPage>('/channel/playlists', { params: page ? { url, page } : { url } }).then(r => r.data),

  /** A YouTube playlist: the header and first videos, or `page` (a nextPage token) for later videos. 410 = token expired. */
  getYoutubePlaylist: (id: string, page?: string) =>
    api.get<YoutubePlaylistPage>('/youtube/playlist', { params: page ? { id, page } : { id } }).then(r => r.data),

  /**
   * Get YouTube channel by ID (legacy shorthand).
   */
  getChannelById: (id: string) =>
    api.get<ChannelModel>(`/channel/${id}`).then(r => r.data),

  /**
   * A page of the Popular feed; pass the previous page's nextCursor as [after].
   * @param service Service ID (default: "youtube")
   */
  getPopular: (service: string, seed: number, after?: string) =>
    api.get<PopularPage>('/popular/feed', { params: { service, seed, after } }).then(r => r.data),

  /**
   * Get comments for a video by full URL (YouTube only).
   */
  getComments: (url: string) =>
    api.get<CommentsModel>('/comments', { params: { url } }).then(r => r.data),
}

// ─────────────────────────────────────────────
// YouTube-specific helpers
// ─────────────────────────────────────────────

/** Channels each profile hid from the Popular tab ("Don't show this") */
export interface HiddenChannel {
  channelUrl: string
  channelName: string
  hiddenAt: number
}

export const popularApi = {
  hidden: () => api.get<HiddenChannel[]>('/popular/hidden').then(r => r.data),
  hide: (channelUrl: string, channelName: string) =>
    api.post('/popular/hidden', { channelUrl, channelName }).then(() => undefined),
  unhide: (channelUrl: string) =>
    api.delete('/popular/hidden', { params: { url: channelUrl } }).then(() => undefined),
}

/** Videos hidden from suggestions */
export const hiddenVideoApi = {
  list: () => api.get<HiddenVideo[]>('/videos/hidden').then(r => r.data),
  ids: () => api.get<string[]>('/videos/hidden/ids').then(r => r.data),
  hide: (video: Omit<HiddenVideo, 'hiddenAt'>) => api.post('/videos/hidden', video).then(() => undefined),
  unhide: (videoId: string) => api.delete('/videos/hidden', { params: { id: videoId } }).then(() => undefined),
}

export const youtubeApi = {
  /** Get metadata for a YouTube video by ID */
  getVideo: (id: string) =>
    api.get<VideoModel>(`/video/${id}`).then(r => r.data),
}

// ─────────────────────────────────────────────
// History
// ─────────────────────────────────────────────

export const historyApi = {
  getAll: () =>
    api.get<HistoryModel[]>('/history').then(r => r.data),

  export: async () => {
    const response = await api.get<JsonEnvelope<HistoryModel>>('/history/export')
    return response.data.data
  },

  import: (payload: HistoryModel[] | JsonEnvelope<HistoryModel>) =>
    api.post<{ added: number; updated: number; alreadyExisted: number }>('/history/import', normalizePayload('history', payload), {
      headers: { 'Content-Type': 'application/json' },
    }).then(r => r.data),

  add: (data: {
    videoId: string; title: string; uploader: string
    thumbnailUrl: string; duration: number
    watchedSeconds?: number; service?: string; url?: string
  }) => api.post('/history', data),

  deleteOne: (id: number) =>
    api.delete(`/history/${id}`),

  clearAll: () =>
    api.delete('/history'),
}

// ─────────────────────────────────────────────
// Watchlist
// ─────────────────────────────────────────────

export const watchlistApi = {
  getAll: () =>
    api.get<WatchlistModel[]>('/watchlist').then(r => r.data),

  export: async () => {
    const response = await api.get<JsonEnvelope<WatchlistModel>>('/watchlist/export')
    return response.data.data
  },

  import: (payload: WatchlistModel[] | JsonEnvelope<WatchlistModel>) =>
    api.post<{ added: number; alreadyExisted: number }>('/watchlist/import', normalizePayload('watchlist', payload), {
      headers: { 'Content-Type': 'application/json' },
    }).then(r => r.data),

  add: (data: {
    videoId: string; title: string; uploader: string
    thumbnailUrl: string; duration: number; service?: string; url?: string
  }) => api.post('/watchlist', data),

  remove: (id: number) =>
    api.delete(`/watchlist/${id}`),
}

// ─────────────────────────────────────────────
// Playlists
// ─────────────────────────────────────────────

export const playlistApi = {
  getAll: () =>
    api.get<PlaylistModel[]>('/playlists').then(r => r.data),

  export: async () => {
    const response = await api.get<JsonEnvelope<PlaylistWithVideos>>('/playlists/export')
    return response.data.data
  },

  import: (payload: PlaylistWithVideos[] | JsonEnvelope<PlaylistWithVideos>) =>
    api.post<{ added: number; alreadyExisted: number }>('/playlists/import', normalizePayload('playlists', payload), {
      headers: { 'Content-Type': 'application/json' },
    }).then(r => r.data),

  getById: (id: number) =>
    api.get<PlaylistWithVideos>(`/playlists/${id}`).then(r => r.data),

  /** The playlists that hold this video */
  containing: (videoId: string) =>
    api.get<PlaylistMembership[]>('/playlists/containing', { params: { videoId } }).then(r => r.data),

  create: (data: { name: string; description?: string }) =>
    api.post<{ id: number }>('/playlists', data).then(r => r.data),

  delete: (id: number) =>
    api.delete(`/playlists/${id}`),

  addVideo: (playlistId: number, data: {
    videoId: string; title: string; uploader: string
    thumbnailUrl: string; duration: number; service?: string; url?: string
  }) => api.post(`/playlists/${playlistId}/videos`, data),

  removeVideo: (playlistId: number, videoItemId: number) =>
    api.delete(`/playlists/${playlistId}/videos/${videoItemId}`),
}

// ─────────────────────────────────────────────
// Subscriptions
// ─────────────────────────────────────────────

export const subscriptionApi = {
  getAll: () =>
    api.get<SubscriptionModel[]>('/subscriptions').then(r => r.data),

  export: async (format: 'json' | 'txt' = 'json') => {
    const response = await api.get<JsonEnvelope<SubscriptionModel> | string>(`/subscriptions/export`, {
      params: { format },
      responseType: format === 'txt' ? 'text' : 'json',
    })

    if (format === 'txt') return response.data as string
    return (response.data as JsonEnvelope<SubscriptionModel>).data as SubscriptionModel[]
  },

  import: (format: 'json' | 'txt', payload: string, overwrite = false) =>
    api.post<{ added: number; alreadySubscribed: number; updated: number; removed: number }>(`/subscriptions/import?format=${format}&overwrite=${overwrite}`, payload, {
      headers: {
        'Content-Type': format === 'json' ? 'application/json' : 'text/plain',
      },
    }).then(r => r.data),

  subscribe: (data: {
    channelId: string; channelName: string
    channelUrl: string; avatarUrl: string; service?: string
  }) => api.post('/subscriptions', data),

  unsubscribe: (id: number) =>
    api.delete(`/subscriptions/${id}`),

  unsubscribeMany: (ids: number[]) =>
    api.delete<{ deleted: number }>('/subscriptions', { data: { ids } }).then(r => r.data),
}

export const appDataApi = {
  exportAll: async () =>
    api.get<{ schemaVersion: number; subscriptions: SubscriptionModel[]; playlists: PlaylistWithVideos[]; history: HistoryModel[]; watchlist: WatchlistModel[] }>('/export').then(r => r.data),

  importAll: (payload: Record<string, unknown>) =>
    api.post('/import', payload, { headers: { 'Content-Type': 'application/json' } }).then(r => r.data),
}

// ─────────────────────────────────────────────
// Feed
// ─────────────────────────────────────────────

export const feedApi = {
  /** Latest videos from all subscribed channels across all services */
  getFeed: () =>
    api.get<VideoModel[]>('/feed').then(r => r.data),
  /** Unwatched recent videos from subscriptions, ranked for the Home page */
  getHome: (offset = 0, limit = 60) =>
    api.get<VideoModel[]>('/feed/home', { params: { offset, limit } }).then(r => r.data),
  /** Whether the backend is currently refreshing subscriptions in the background */
  getStatus: () =>
    api.get<FeedStatus>('/feed/status').then(r => r.data),
  /** Ask the backend to re-fetch every subscribed channel now */
  refresh: () =>
    api.post('/feed/refresh').then(() => undefined),
}

export type FeedStatus = {
  refreshing: boolean
  pendingChannels: number
  lastRefreshAt: number
  neverFetchedChannels: number
}

// ─────────────────────────────────────────────
// Downloads
// ─────────────────────────────────────────────

export const downloadApi = {
  getAll: () =>
    api.get<DownloadModel[]>('/downloads').then(r => r.data),

  getById: (id: number) =>
    api.get<DownloadModel>(`/downloads/${id}`).then(r => r.data),

  start: (data: {
    videoId: string; title: string; uploader: string
    thumbnailUrl: string; streamUrl: string
    audioStreamUrl?: string; subtitleUrl?: string; subtitleLanguage?: string
    quality: string; isAudioOnly?: boolean; service?: string
    /** Make an MP4 for a phone to save; the phone deletes it once it has it */
    forPhone?: boolean
  }) => api.post<{ id: number }>('/downloads', data).then(r => r.data),

  /** Re-queue a FAILED download using its stored stream URL */
  retry: (id: number) =>
    api.post<{ id: number }>(`/downloads/${id}/retry`).then(r => r.data),

  pause: (id: number) =>
    api.post(`/downloads/${id}/pause`),

  resume: (id: number) =>
    api.post<{ id: number }>(`/downloads/${id}/resume`).then(r => r.data),

  delete: (id: number) =>
    api.delete(`/downloads/${id}`),

  /** Whether you may download, and space used / allowed */
  usage: () => api.get<DownloadUsage>('/downloads/usage').then(r => r.data),

  /** Direct URL to download the completed file to the user's device */
  getFileUrl: (id: number) => `/api/downloads/${id}/file`,

  /** Inline, seekable stream of a completed download for the local player (works offline) */
  getPlayUrl: (id: number) => `/api/downloads/${id}/play`,

  /** Embedded subtitles of a completed download, as WebVTT */
  getSubtitlesUrl: (id: number) => `/api/downloads/${id}/subtitles`,
}

export const storageSettingsApi = {
  /** Get current storage paths */
  get: () => api.get<{
    downloadsDir: string
    dataDir: string
    trendingCountry?: string
  }>('/settings/storage').then(r => r.data),
  update: (payload: { downloadsDir?: string; dataDir?: string; trendingCountry?: string }) =>
    api.post('/settings/storage', payload),
};

// ─────────────────────────────────────────────
// Device playback (Spotify-style "Connect")
// ─────────────────────────────────────────────

export const connectApi = {
  snapshot: () =>
    api.get<import('../connect/types').ConnectSnapshot>('/connect').then(r => r.data),
  report: (deviceId: string, state: Omit<import('../connect/types').PlaybackState, 'updatedAt'>, takeOver: boolean) =>
    api.post('/connect/state', { deviceId, state, takeOver }),
  command: (command: import('../connect/types').ConnectCommand, deviceId?: string) =>
    api.post('/connect/command', { deviceId, command }),
  transfer: (deviceId: string, play?: boolean) =>
    api.post('/connect/transfer', { deviceId, play }),
  rename: (deviceId: string, name: string) =>
    api.post('/connect/rename', { deviceId, name }),
  /** Sign in a TV or console (the Switch app) by the code it shows */
  pair: (code: string) =>
    api.post<{ deviceName: string }>('/pair/approve', { code }).then(r => r.data),
}

// ─────────────────────────────────────────────
// Play queue ("Up next"), shared by all of a profile's devices
// ─────────────────────────────────────────────

/** Play all's order, kept on the server so another of your devices can carry on with the playlist (not the Connect queue) */
export const playlistContextApi = {
  save: (context: import('../playlist/playlistContext').PlaylistContext) =>
    api.put(`/playlist-context/${encodeURIComponent(context.id)}`, context),
  get: (id: string) =>
    api.get<import('../playlist/playlistContext').PlaylistContext>(`/playlist-context/${encodeURIComponent(id)}`).then(r => r.data),
}

export const queueApi = {
  list: () => api.get<import('../connect/types').QueueItem[]>('/queue').then(r => r.data),
  add: (video: import('../connect/types').ConnectVideo, next = false) =>
    api.post<import('../connect/types').QueueItem[]>('/queue', { video, next }).then(r => r.data),
  remove: (id: number) => api.delete(`/queue/${id}`),
  clear: () => api.delete('/queue'),
  /** Takes the first video off the queue; with a device id, that device plays it */
  next: (deviceId?: string) =>
    api.post<{ video: import('../connect/types').ConnectVideo } | ''>('/queue/next', { deviceId })
      .then(r => (r.status === 204 || !r.data ? null : r.data.video)),
}

// ─────────────────────────────────────────────
// Music tab (YouTube Music)
// ─────────────────────────────────────────────

export const musicApi = {
  search: (q: string, type: MusicSearchType) =>
    api.get<MusicSearchResult>('/music/search', { params: { q, type } }).then(r => r.data),
  collection: (url: string) =>
    api.get<MusicCollectionDetails>('/music/collection', { params: { url } }).then(r => r.data),
  radio: (id: string) =>
    api.get<{ seedId: string; tracks: MusicTrack[] }>(`/music/radio/${encodeURIComponent(id)}`).then(r => r.data.tracks),
  artist: (channelId: string) =>
    api.get<MusicArtistPage>(`/music/artist/${encodeURIComponent(channelId)}`).then(r => r.data),

  // Library (each profile's own)
  likes: () => api.get<MusicTrack[]>('/music/likes').then(r => r.data),
  like: (track: MusicTrack) => api.post('/music/likes', track),
  unlike: (id: string) => api.delete(`/music/likes/${encodeURIComponent(id)}`),

  playlists: () => api.get<MusicPlaylistSummary[]>('/music/playlists').then(r => r.data),
  playlist: (id: number) => api.get<MusicPlaylistDetails>(`/music/playlists/${id}`).then(r => r.data),
  createPlaylist: (name: string, tracks: MusicTrack[] = []) =>
    api.post<{ id: number }>('/music/playlists', { name, tracks }).then(r => r.data.id),
  renamePlaylist: (id: number, name: string) => api.put(`/music/playlists/${id}`, { name }),
  deletePlaylist: (id: number) => api.delete(`/music/playlists/${id}`),
  addToPlaylist: (id: number, tracks: MusicTrack[]) =>
    api.post<{ added: number }>(`/music/playlists/${id}/tracks`, { tracks }).then(r => r.data.added),
  removeFromPlaylist: (id: number, itemId: number) => api.delete(`/music/playlists/${id}/tracks/${itemId}`),
  moveInPlaylist: (id: number, itemId: number, to: number) =>
    api.put(`/music/playlists/${id}/tracks/${itemId}/position`, { to }),

  followed: () => api.get<FollowedArtist[]>('/music/artists').then(r => r.data),
  follow: (artist: MusicArtist) => api.post('/music/artists', artist),
  unfollow: (channelId: string) => api.delete(`/music/artists/${encodeURIComponent(channelId)}`),

  saved: () => api.get<MusicCollection[]>('/music/saved').then(r => r.data),
  save: (collection: MusicCollection) => api.post('/music/saved', collection),
  unsave: (listId: string) => api.delete(`/music/saved/${encodeURIComponent(listId)}`),
}

// ─────────────────────────────────────────────
// Streamer VOD archives
// ─────────────────────────────────────────────

/** Path of a VOD key below /archive/<source>/play/: keeps the slashes, encodes each part */
export const archiveKeyPath = (key: string) => key.split('/').map(encodeURIComponent).join('/')

export const archiveApi = {
  sources: () =>
    api.get<ArchiveSourceModel[]>('/archive/sources').then(r => r.data),

  vods: (source: string) =>
    api.get<ArchiveVodModel[]>(`/archive/${encodeURIComponent(source)}/vods`).then(r => r.data),

  /** The video link for a VOD (24 h); refresh = ask for a new one after it expired */
  play: (source: string, key: string, refresh = false) =>
    api.get<ArchivePlayModel>(`/archive/${encodeURIComponent(source)}/play/${archiveKeyPath(key)}`, {
      params: refresh ? { refresh: 1 } : undefined,
    }).then(r => r.data),
}

// ─────────────────────────────────────────────
// Podcast user state (M5.1c): progress sync. Gates and error codes: docs/PODCAST_USER_STATE.md
// ─────────────────────────────────────────────

export interface PodcastProgressItem {
  videoId: string
  position: number
  duration: number
  done: boolean
  at: number
  resetToken?: string | null
}
export interface PodcastItemResult {
  videoId: string
  status: string
  resetToken?: string | null
  current?: PodcastProgressItem | null
}

export const podcastStateApi = {
  getProgress: (cursor: string | null) =>
    api.get<{ epoch: string; items: PodcastProgressItem[]; nextCursor?: string | null }>('/podcasts/progress', {
      params: { limit: 500, ...(cursor ? { cursor } : {}) },
    }).then(r => ({ epoch: r.data.epoch, items: r.data.items, nextCursor: r.data.nextCursor ?? null })),
  putProgress: (epoch: string, items: PodcastProgressItem[]) =>
    api.put<{ epoch: string; results: PodcastItemResult[] }>('/podcasts/progress', { epoch, items }).then(r => r.data),
  resetProgress: (epoch: string, videoIds: string[]) =>
    api.post<{ epoch: string; results: PodcastItemResult[] }>('/podcasts/progress/reset', { epoch, videoIds }).then(r => r.data),
  clearProgress: (epoch: string | null) =>
    api.post<{ epoch: string }>('/podcasts/progress/clear', epoch ? { epoch } : {}).then(r => r.data),
}

// ─────────────────────────────────────────────
// Podcasts (M5.2a): find, follow and list episodes. Episodes are listed only
// for shows you follow (owner decision O4); the server enforces it.
// ─────────────────────────────────────────────

export type FollowBody = { showId: number } | { indexId: number } | { url: string; override?: boolean }

export const podcastApi = {
  search: (q: string, cursor?: string | null) =>
    api.get<{ query: string; results: PodcastShow[]; nextCursor?: string | null }>('/podcasts/search', {
      params: cursor ? { q, cursor } : { q },
    }).then(r => r.data),
  /** Shows of the public list; `available` is false until the server has its copy */
  directory: (q: string) =>
    api.get<{ available: boolean; results: PodcastDirectoryShow[] }>('/podcasts/directory/search', { params: { q } }).then(r => r.data),
  resolve: (url: string) =>
    api.get<PodcastResolved>('/podcasts/resolve', { params: { url } }).then(r => r.data),
  show: (id: number) => api.get<PodcastShow>(`/podcasts/shows/${id}`).then(r => r.data),
  /** Newest first unless `order` says otherwise (the server sorts, so paging stays right) */
  episodes: (id: number, cursor?: string | null, order: 'newest' | 'oldest' = 'newest') =>
    api.get<PodcastEpisodePage>(`/podcasts/shows/${id}/episodes`, {
      // feed=1: also the episodes that only have the publisher's audio
      params: cursor ? { limit: 50, order, feed: 1, cursor } : { limit: 50, order, feed: 1 },
    }).then(r => r.data),
  subscriptions: () =>
    api.get<{ subscriptions: PodcastSubscription[] }>('/podcasts/subscriptions').then(r => r.data.subscriptions),
  subscription: (showId: number) =>
    api.get<PodcastSubscription>(`/podcasts/subscriptions/${showId}`).then(r => r.data),
  follow: (body: FollowBody) =>
    api.post<PodcastSubscription>('/podcasts/subscriptions', body).then(r => r.data),
  unfollow: (showId: number) => api.delete(`/podcasts/subscriptions/${showId}`).then(() => undefined),
  refresh: (showId: number) =>
    api.post<{ status: string; notBefore?: string | null }>(`/podcasts/subscriptions/${showId}/refresh`).then(r => r.data),
}

/** Why YouTube won't give out a video (members-only, private...), in the server's words; null for any other failure */
export function videoUnavailableReason(error: unknown): string | null {
  const data = (error as { response?: { data?: unknown } })?.response?.data as { error?: unknown; message?: unknown } | undefined
  return data?.error === 'video_unavailable' && typeof data.message === 'string' ? data.message : null
}

/** The server's machine-readable error code (PodcastApiError.code), if any */
export function apiErrorCode(error: unknown): string | null {
  const data = (error as { response?: { data?: unknown } })?.response?.data
  if (data && typeof data === 'object' && 'code' in data && typeof (data as { code: unknown }).code === 'string') {
    return (data as { code: string }).code
  }
  return null
}

/** The HTTP status of a failed request, if any */
export function apiStatus(error: unknown): number | null {
  const status = (error as { response?: { status?: unknown } })?.response?.status
  return typeof status === 'number' ? status : null
}
