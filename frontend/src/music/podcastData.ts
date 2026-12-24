/**
 * Podcasts in ChruPipe Music: the server data the screens share (followed
 * shows, follow and unfollow). Each profile has its own follows.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { podcastApi } from '../api/client'
import type { PodcastSubscription } from '../types'

export const PODCAST_SUBSCRIPTIONS = ['podcast-subscriptions'] as const

/** While a followed show's first episode fetch is waiting or running, ask again this often */
export const REFRESH_POLL_MS = 5_000

export function usePodcastSubscriptions() {
  return useQuery({
    queryKey: PODCAST_SUBSCRIPTIONS,
    queryFn: podcastApi.subscriptions,
    staleTime: 60_000,
    // While a new follow's first episode fetch runs, keep asking how it's going
    refetchInterval: q => (q.state.data?.some(episodesComing) ? REFRESH_POLL_MS : false),
  })
}

/** The follow for one show, or null when not followed (undefined while loading) */
export function findSubscription(list: PodcastSubscription[] | undefined, showId: number): PodcastSubscription | null | undefined {
  if (!list) return undefined
  return list.find(s => s.showId === showId) ?? null
}

/** Whether the show's episodes are still being fetched for the first time (or right now) */
export function episodesComing(sub: PodcastSubscription | null | undefined): boolean {
  if (!sub) return false
  return sub.refresh.refreshing || sub.refresh.queued || sub.refresh.status === 'never'
}

export function useFollowPodcast() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: { showId: number } | { url: string; override?: boolean }) => podcastApi.follow(body),
    onSuccess: sub => {
      qc.setQueryData<PodcastSubscription[]>(PODCAST_SUBSCRIPTIONS, old =>
        old ? [sub, ...old.filter(s => s.showId !== sub.showId)] : [sub])
      qc.invalidateQueries({ queryKey: ['podcast-episodes', sub.showId] })
    },
    onSettled: () => qc.invalidateQueries({ queryKey: PODCAST_SUBSCRIPTIONS }),
  })
}

export function useUnfollowPodcast() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (showId: number) => podcastApi.unfollow(showId),
    onSuccess: (_, showId) => {
      qc.setQueryData<PodcastSubscription[]>(PODCAST_SUBSCRIPTIONS, old => old?.filter(s => s.showId !== showId))
      qc.removeQueries({ queryKey: ['podcast-episodes', showId] })
    },
    onSettled: () => qc.invalidateQueries({ queryKey: PODCAST_SUBSCRIPTIONS }),
  })
}

/** The episode list must be asked for again: the first fetch just finished (was coming, now isn't) */
export function episodesJustArrived(wasComing: boolean, coming: boolean): boolean {
  return wasComing && !coming
}

/**
 * "Getting the episodes…" instead of "No episodes yet.": followed, no episodes, and the server hasn't completed a refresh
 * of this show (or is working on one right now)
 */
export function stillGettingEpisodes(sub: PodcastSubscription | null | undefined, episodeCount: number): boolean {
  if (!sub || episodeCount > 0) return false
  return episodesComing(sub) || (sub.refresh.status !== 'complete' && sub.refresh.status !== 'limited' && sub.refresh.status !== 'failed' && !sub.refresh.lastRefreshedAt)
}
