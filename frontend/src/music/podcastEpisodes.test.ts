import { describe, expect, it } from 'vitest'
import {
  DEFAULT_VIEW, EPISODE_FILTERS, EPISODE_SORTS, autoDownloadPlan, episodeDownloadState, episodeMetaLine, isNewEpisode, matchesFilter, parseView, publishedLabel, shouldLoadMore,
  spotifyDuration, viewEpisodes,
} from './podcastEpisodes'

const NOW = new Date(2026, 11, 21, 12, 0).getTime()
const day = 24 * 3600_000
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 19)

describe('isNewEpisode', () => {
  const sub = iso(NOW - 30 * day)
  it('is new when seen after the follow, within a week, and untouched', () => {
    expect(isNewEpisode({ firstSeenAt: iso(NOW - 2 * day) }, sub, undefined, NOW)).toBe(true)
  })
  it('is not new when seen before the follow, or not followed', () => {
    expect(isNewEpisode({ firstSeenAt: iso(NOW - 40 * day) }, sub, undefined, NOW)).toBe(false)
    expect(isNewEpisode({ firstSeenAt: iso(NOW - 2 * day) }, null, undefined, NOW)).toBe(false)
    expect(isNewEpisode({ firstSeenAt: null }, sub, undefined, NOW)).toBe(false)
  })
  it('is not new after a week', () => {
    expect(isNewEpisode({ firstSeenAt: iso(NOW - 8 * day) }, sub, undefined, NOW)).toBe(false)
  })
  it('played or started clears it', () => {
    const e = { firstSeenAt: iso(NOW - day) }
    expect(isNewEpisode(e, sub, { position: 0, done: true }, NOW)).toBe(false)
    expect(isNewEpisode(e, sub, { position: 30, done: false }, NOW)).toBe(false)
    expect(isNewEpisode(e, sub, { position: 0, done: false }, NOW)).toBe(true)
  })
  it('a just-followed show does not make its old episodes new', () => {
    const justFollowed = iso(NOW - 60_000)
    const old = { firstSeenAt: iso(NOW - 1000), publishedAt: '2026-06-01' }
    expect(isNewEpisode(old, justFollowed, undefined, NOW)).toBe(false)
    expect(isNewEpisode({ firstSeenAt: iso(NOW - 1000), publishedAt: '2026-12-20' }, justFollowed, undefined, NOW)).toBe(true)
    expect(isNewEpisode({ firstSeenAt: iso(NOW - 1000), publishedAt: null }, justFollowed, undefined, NOW)).toBe(true)
  })
})

describe('publishedLabel', () => {
  const now = new Date(2026, 11, 21, 9, 0) // Monday
  it('weekday within the last week', () => {
    expect(publishedLabel('2026-12-20', 'day', now)).toBe('Sunday')
    expect(publishedLabel('2026-12-21', 'day', now)).toBe('Today')
    expect(publishedLabel('2026-12-15', 'day', now)).toBe('Tuesday')
  })
  it('month and day this year, with the year before', () => {
    expect(publishedLabel('2026-12-13', 'day', now)).toBe('Dec 13')
    expect(publishedLabel('2025-12-13', 'day', now)).toBe('Dec 13, 2025')
  })
  it('a week-precision date never claims a weekday', () => {
    expect(publishedLabel('2026-12-17', 'week', now)).toBe('Dec 17')
  })
  it('month and year precision', () => {
    expect(publishedLabel('2025-12-21', 'month', now)).toBe('Dec 2025')
    expect(publishedLabel('2025-12-21', 'year', now)).toBe('2025')
  })
  it('nothing for no or bad date', () => {
    expect(publishedLabel(null, null, now)).toBe('')
    expect(publishedLabel('soon', 'day', now)).toBe('')
  })
})

describe('lengths', () => {
  it('formats like Spotify', () => {
    expect(spotifyDuration(5460)).toBe('1 hr 31 min')
    expect(spotifyDuration(7200)).toBe('2 hr')
    expect(spotifyDuration(2040)).toBe('34 min')
  })
  it('meta line: date and length, or time left', () => {
    expect(episodeMetaLine('Sunday', { state: 'new' }, 5460)).toBe('Sunday • 1 hr 31 min')
    expect(episodeMetaLine('Sunday', { state: 'progress', leftSeconds: 2040 }, 5460)).toBe('Sunday • 34 min left')
    expect(episodeMetaLine('', { state: 'new' }, 600)).toBe('10 min')
    expect(episodeMetaLine('Sunday', { state: 'new' }, null)).toBe('Sunday')
  })
})

describe('filter, sort and paging', () => {
  const eps = ['a', 'b', 'c', 'd'].map(videoId => ({ videoId, title: videoId, thumbnailUrl: '' }))
  const progress: Record<string, { position: number; done: boolean }> = { a: { position: 0, done: true }, b: { position: 50, done: false } }
  const view = (filter: Parameters<typeof matchesFilter>[0], sort: 'newest' | 'oldest' = 'newest') =>
    viewEpisodes(eps, { filter, sort }, id => progress[id]).map(e => e.videoId)
  it('has exactly the three filters, labelled as the owner asked', () => {
    expect(EPISODE_FILTERS.map(f => f.label)).toEqual(['All Episodes', 'Unplayed', 'In Progress'])
    expect(EPISODE_SORTS.map(f => f.label)).toEqual(['Newest first', 'Oldest first'])
  })
  it('filters', () => {
    expect(view('all')).toEqual(['a', 'b', 'c', 'd'])
    expect(view('unplayed')).toEqual(['b', 'c', 'd'])
    expect(view('in-progress')).toEqual(['b'])
  })
  it('keeps the server order whatever the sort (the server does the sorting)', () => {
    expect(view('all', 'oldest')).toEqual(['a', 'b', 'c', 'd'])
  })
  it('newest first is the default', () => {
    expect(DEFAULT_VIEW.sort).toBe('newest')
    expect(parseView(undefined).sort).toBe('newest')
  })
  it('loads more only while few rows show, pages remain and under the cap', () => {
    expect(shouldLoadMore(3, true, 0)).toBe(true)
    expect(shouldLoadMore(10, true, 0)).toBe(false)
    expect(shouldLoadMore(3, false, 0)).toBe(false)
    expect(shouldLoadMore(3, true, 5)).toBe(false)
  })
  it('remembered views are checked', () => {
    expect(parseView({ filter: 'in-progress', sort: 'oldest' })).toEqual({ filter: 'in-progress', sort: 'oldest' })
    expect(parseView({ filter: 'played', sort: 'oldest' })).toEqual({ filter: 'all', sort: 'oldest' })   // an old choice that no longer exists
    expect(parseView({ filter: 'bogus', sort: 7 })).toEqual({ filter: 'all', sort: 'newest' })
    expect(parseView(null)).toEqual({ filter: 'all', sort: 'newest' })
  })
})

describe('autoDownloadPlan', () => {
  const ids = ['e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'e7']
  const eps = ids.map(videoId => ({ videoId }))
  const none = () => false
  it('saves the newest 5 unplayed', () => {
    expect(autoDownloadPlan(eps, none, [])).toEqual({ save: ['e1', 'e2', 'e3', 'e4', 'e5'], remove: [] })
  })
  it('skips played ones and reaches further back', () => {
    const played = (id: string) => id === 'e1' || id === 'e3'
    expect(autoDownloadPlan(eps, played, []).save).toEqual(['e2', 'e4', 'e5', 'e6', 'e7'])
  })
  it('does not save what is already saved or coming, but tries a failed one again', () => {
    const saved = [{ id: 'e1', auto: true, status: 'done' as const }, { id: 'e2', auto: false, status: 'failed' as const }, { id: 'e3', auto: true, status: 'queued' as const }]
    expect(autoDownloadPlan(eps, none, saved).save).toEqual(['e2', 'e4', 'e5'])
  })
  it('removes auto-saved episodes that are played and no longer wanted', () => {
    const played = (id: string) => id === 'e1'
    const saved = [{ id: 'e1', auto: true, status: 'done' as const }, { id: 'e2', auto: true, status: 'done' as const }]
    expect(autoDownloadPlan(eps, played, saved).remove).toEqual(['e1'])
  })
  it('never removes one saved by hand, or one still unplayed and wanted', () => {
    const played = (id: string) => id === 'e1'
    const saved = [{ id: 'e1', auto: false, status: 'done' as const }, { id: 'e2', auto: true, status: 'done' as const }]
    expect(autoDownloadPlan(eps, played, saved).remove).toEqual([])
  })
  it('keeps an unplayed auto episode that fell out of the newest 5', () => {
    const saved = [{ id: 'e7', auto: true, status: 'done' as const }]
    expect(autoDownloadPlan(eps, none, saved).remove).toEqual([])
  })
})

describe('episodeDownloadState', () => {
  it('maps the saved copy to the button', () => {
    expect(episodeDownloadState(undefined)).toEqual({ state: 'none' })
    expect(episodeDownloadState({ status: 'done', bytes: 1, total: 1 })).toEqual({ state: 'saved' })
    expect(episodeDownloadState({ status: 'failed', bytes: 0, total: 0 })).toEqual({ state: 'failed' })
    expect(episodeDownloadState({ status: 'downloading', bytes: 25, total: 100 })).toEqual({ state: 'working', progress: 0.25 })
    expect(episodeDownloadState({ status: 'queued', bytes: 0, total: 0 })).toEqual({ state: 'working', progress: 0 })
  })
})
