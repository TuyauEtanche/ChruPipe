import { api } from '../../api/client'
import type {
  PodcastDirectoryShow, PodcastShow, PodcastResolved, PodcastSubscription, PodcastEpisode, PodcastEpisodePage,
  PodcastFollowedEpisode,
} from './types'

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
  /** One episode of a followed show, with its text */
  episode: (id: string) => api.get<PodcastEpisode>(`/podcasts/episodes/${encodeURIComponent(id)}`).then(r => r.data),
  /** What the followed shows published lately (Music Home) */
  newEpisodes: () =>
    api.get<{ episodes: PodcastFollowedEpisode[] }>('/podcasts/new-episodes').then(r => r.data.episodes),
  /** Up to 20 episodes of followed shows; ids it doesn't know are left out */
  episodesByIds: (ids: string[]) =>
    api.get<{ episodes: PodcastFollowedEpisode[] }>('/podcasts/episodes', { params: { ids: ids.join(',') } }).then(r => r.data.episodes),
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
