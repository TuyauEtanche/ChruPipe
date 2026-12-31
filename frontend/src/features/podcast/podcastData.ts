/**
 * Podcasts in ChruPipe Music: the server data the screens share (followed
 * shows, follow and unfollow). Each profile has its own follows.
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { podcastApi, type FollowBody } from './api'
import type { PodcastSubscription } from './types'

export const PODCAST_SUBSCRIPTIONS = ['podcast-subscriptions'] as const
export const PODCAST_NEW_EPISODES = ['podcast-new-episodes'] as const
export const PODCAST_EPISODES_BY_ID = ['podcast-episodes-by-id'] as const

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

/** Home's "New episodes"; nothing to ask when nothing is followed */
export function useNewEpisodes(follows: boolean) {
  return useQuery({ queryKey: PODCAST_NEW_EPISODES, queryFn: podcastApi.newEpisodes, staleTime: 60_000, enabled: follows })
}

/** Home's "Continue listening": details of the started episodes. Only which ids matter, not their order. */
export function useEpisodesById(ids: string[]) {
  const sorted = [...ids].sort()
  return useQuery({
    queryKey: [...PODCAST_EPISODES_BY_ID, sorted],
    queryFn: () => podcastApi.episodesByIds(sorted),
    staleTime: 60_000,
    placeholderData: keepPreviousData,
    enabled: sorted.length > 0,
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

/** The follows, and what Home lists from them */
export function invalidateFollows(qc: QueryClient) {
  qc.invalidateQueries({ queryKey: PODCAST_NEW_EPISODES })
  qc.invalidateQueries({ queryKey: PODCAST_EPISODES_BY_ID })
  return qc.invalidateQueries({ queryKey: PODCAST_SUBSCRIPTIONS })
}

export function useFollowPodcast() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: FollowBody) => podcastApi.follow(body),
    onSuccess: sub => {
      qc.setQueryData<PodcastSubscription[]>(PODCAST_SUBSCRIPTIONS, old =>
        old ? [sub, ...old.filter(s => s.showId !== sub.showId)] : [sub])
      qc.invalidateQueries({ queryKey: ['podcast-episodes', sub.showId] })
    },
    onSettled: () => invalidateFollows(qc),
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
    onSettled: () => invalidateFollows(qc),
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
