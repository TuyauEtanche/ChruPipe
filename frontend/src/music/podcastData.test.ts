import { describe, expect, it } from 'vitest'
import { episodesComing, episodesJustArrived, stillGettingEpisodes } from './podcastData'
import type { PodcastSubscription } from '../types'

const sub = (refresh: Partial<PodcastSubscription['refresh']>): PodcastSubscription => ({
  showId: 1, addedVia: 'manual', subscribedAt: '2026-12-21T10:00:00',
  show: { id: 1, sourceType: 'youtube_playlist', sourceId: 'PL1', title: 'S', publisher: '', publisherId: '', description: '', thumbnailUrl: '', flaggedPodcast: true },
  refresh: { status: 'never', refreshing: false, queued: false, ...refresh },
})

describe('first follow shows the episodes without a reload (#88)', () => {
  it('asks for the list again exactly when the first fetch ends', () => {
    expect(episodesJustArrived(true, false)).toBe(true)
    expect(episodesJustArrived(true, true)).toBe(false)
    expect(episodesJustArrived(false, false)).toBe(false)
    expect(episodesJustArrived(false, true)).toBe(false)
  })
  it('the transition follows the refresh state', () => {
    const states = [sub({ status: 'never', queued: true }), sub({ status: 'never', refreshing: true }), sub({ status: 'complete', lastRefreshedAt: '2026-12-21T10:01:00' })]
    const coming = states.map(episodesComing)
    expect(coming).toEqual([true, true, false])
    expect(episodesJustArrived(coming[1], coming[2])).toBe(true)
  })
  it('says getting the episodes, not "No episodes yet.", while nothing has completed', () => {
    expect(stillGettingEpisodes(sub({ status: 'never', queued: true }), 0)).toBe(true)
    expect(stillGettingEpisodes(sub({ status: 'partial' }), 0)).toBe(true)
    expect(stillGettingEpisodes(sub({ status: 'complete', lastRefreshedAt: '2026-12-21T10:01:00' }), 0)).toBe(false)
    expect(stillGettingEpisodes(sub({ status: 'failed' }), 0)).toBe(false)
    expect(stillGettingEpisodes(sub({ status: 'never' }), 4)).toBe(false)
    expect(stillGettingEpisodes(null, 0)).toBe(false)
  })
})
