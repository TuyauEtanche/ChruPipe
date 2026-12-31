import { describe, expect, it } from 'vitest'
import { continueIds, freshEpisodes } from './homeEpisodes'
import type { EpisodeProgress } from './episodeProgress'
import type { PodcastFollowedEpisode } from './types'

const progress = (position: number, at: number, done = false): EpisodeProgress => ({ position, duration: 3600, at, done })

describe('continueIds', () => {
  it('lists started, unfinished episodes, the latest first, up to the cap', () => {
    const all = { old: progress(100, 1), latest: progress(100, 3), mid: progress(5, 2), barely: progress(4, 9), finished: progress(3600, 8, true) }
    expect(continueIds(all)).toEqual(['latest', 'mid', 'old'])
    expect(continueIds(all, 2)).toEqual(['latest', 'mid'])
  })
})

describe('freshEpisodes', () => {
  const now = Date.parse('2026-12-20T12:00:00')
  const entry = (showId: number, videoId: string): PodcastFollowedEpisode => ({
    showId, episode: { videoId, title: videoId, thumbnailUrl: '', firstSeenAt: '2026-12-19T12:00:00' },
  })
  const subs = [{ showId: 1, subscribedAt: '2026-12-01T00:00:00' }]

  it('keeps at most 3 per show in the given order, without started ones or unfollowed shows', () => {
    const list = [entry(1, 'a'), entry(2, 'x'), entry(1, 'started'), entry(1, 'b'), entry(1, 'c'), entry(1, 'd')]
    const out = freshEpisodes(list, subs, id => (id === 'started' ? progress(60, 1) : undefined), now)
    expect(out.map(e => e.episode.videoId)).toEqual(['a', 'b', 'c'])
  })
})
