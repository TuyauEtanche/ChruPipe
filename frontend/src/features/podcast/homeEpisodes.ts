/** What Music Home lists from podcasts (pure, tested in homeEpisodes.test.ts) */
import { MIN_RESUME_S, type EpisodeProgress } from './episodeProgress'
import { isNewEpisode } from './podcastEpisodes'
import type { PodcastFollowedEpisode, PodcastSubscription } from './types'

/** At most this many new episodes of one show */
export const NEW_PER_SHOW = 3

/** Started and not finished */
export function inProgress(progress: Pick<EpisodeProgress, 'position' | 'done'> | undefined): boolean {
  return !!progress && !progress.done && progress.position >= MIN_RESUME_S
}

/** The started episodes, the one listened to last first */
export function continueIds(all: Record<string, EpisodeProgress>, max = 20): string[] {
  return Object.entries(all)
    .filter(([, p]) => inProgress(p))
    .sort((a, b) => b[1].at - a[1].at)
    .slice(0, max)
    .map(([id]) => id)
}

/** The server's recent episodes that are still new for this device, a few per show, in the server's order */
export function freshEpisodes(
  entries: PodcastFollowedEpisode[], subs: Pick<PodcastSubscription, 'showId' | 'subscribedAt'>[],
  progressOf: (id: string) => Pick<EpisodeProgress, 'position' | 'done'> | undefined, now: number,
): PodcastFollowedEpisode[] {
  const since = new Map(subs.map(s => [s.showId, s.subscribedAt]))
  const taken = new Map<number, number>()
  return entries.filter(({ showId, episode }) => {
    if (!isNewEpisode(episode, since.get(showId), progressOf(episode.videoId), now)) return false
    const n = taken.get(showId) ?? 0
    taken.set(showId, n + 1)
    return n < NEW_PER_SHOW
  })
}
