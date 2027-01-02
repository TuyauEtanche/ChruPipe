import { describe, expect, it } from 'vitest'
import type { HistoryModel } from '../../types'
import type { MovieEpisode } from './api'
import { episodeAfter, inOrder, openingEpisode } from './episodes'

const ep = (season: number, episode: number): MovieEpisode => ({ id: `v:${season}:${episode}`, season, episode })
const seen = (season: number, episode: number, watchedSeconds: number) =>
  ({ videoId: `movies:series:s:${season}:${episode}`, watchedSeconds, duration: 1000 }) as HistoryModel

const ordered = inOrder([ep(2, 1), ep(0, 1), ep(1, 2), ep(1, 1)])

describe('episodes', () => {
  it('run by season then number, specials last and never played into', () => {
    expect(ordered.map(e => e.id)).toEqual(['v:1:1', 'v:1:2', 'v:2:1', 'v:0:1'])
    expect(episodeAfter(ordered, ep(1, 2))?.id).toBe('v:2:1')
    expect(episodeAfter(ordered, ep(2, 1))).toBeUndefined()
  })

  it('open on the asked one, the unfinished one, or the one after the finished one', () => {
    expect(openingEpisode(ordered, 's', [], { season: 2, episode: 1 })?.id).toBe('v:2:1')
    expect(openingEpisode(ordered, 's', [seen(1, 2, 400)])?.id).toBe('v:1:2')
    expect(openingEpisode(ordered, 's', [seen(1, 2, 999)])?.id).toBe('v:2:1')
    expect(openingEpisode(ordered, 'other', [seen(1, 2, 400)])?.id).toBe('v:1:1')
  })
})
