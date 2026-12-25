import { describe, expect, it } from 'vitest'
import { episodeState, episodeTrack, formatMinutes, podcastQueryKind, startSecondsParam, watchEpisodePath } from './podcast'
import { ownerPath } from '../../player/ownerPath'
import { artistPath } from '../../music/library'
import type { MusicTrack } from '../../types'
import type { PodcastEpisode } from './types'

const show = { id: 7, title: 'Deep Talks', thumbnailUrl: 'show.jpg' }
const ep: PodcastEpisode = { videoId: 'abc123', title: 'Episode 1', durationSeconds: 1800, thumbnailUrl: 'ep.jpg' }

describe('episodeTrack', () => {
  it('makes a podcast track from the episode and its show', () => {
    expect(episodeTrack(ep, show)).toEqual({
      id: 'abc123', title: 'Episode 1', artist: 'Deep Talks', duration: 1800, thumbnailUrl: 'ep.jpg', kind: 'podcast', showId: 7,
    })
  })
  it('falls back to the show cover and a zero duration', () => {
    const t = episodeTrack({ ...ep, thumbnailUrl: '', durationSeconds: null }, show)
    expect(t.thumbnailUrl).toBe('show.jpg')
    expect(t.duration).toBe(0)
    expect(episodeTrack({ ...ep, durationSeconds: undefined }, show).duration).toBe(0)
    expect(episodeTrack({ ...ep, durationSeconds: -5 }, show).duration).toBe(0)
  })
})

describe('ownerPath', () => {
  it('sends an episode to its show page', () => {
    expect(ownerPath(episodeTrack(ep, show))).toBe('/music/podcast/7')
  })
  it('sends a song to its artist', () => {
    const song: MusicTrack = { id: 's', title: 'S', artist: 'Neon Coast', artistUrl: 'https://www.youtube.com/channel/UCabcdefghijklmnopqrstuv', duration: 1, thumbnailUrl: '' }
    expect(ownerPath(song)).toBe(artistPath(song))
    expect(ownerPath(song)).toBe('/music/artist/UCabcdefghijklmnopqrstuv')
  })
  it('does not use the show page for a podcast track without a show', () => {
    const t: MusicTrack = { id: 'x', title: 'X', artist: 'Someone', duration: 1, thumbnailUrl: '', kind: 'podcast' }
    expect(ownerPath(t)).toBe(artistPath(t))
  })
})

describe('watchEpisodePath', () => {
  it('has no start time under 1 s', () => {
    expect(watchEpisodePath('abc')).toBe('/watch/abc')
    expect(watchEpisodePath('abc', 0.9)).toBe('/watch/abc')
    expect(watchEpisodePath('abc', -3)).toBe('/watch/abc')
  })
  it('floors to whole seconds', () => {
    expect(watchEpisodePath('abc', 1)).toBe('/watch/abc?t=1')
    expect(watchEpisodePath('abc', 90.9)).toBe('/watch/abc?t=90')
  })
  it('caps at a day', () => {
    expect(watchEpisodePath('abc', 86400)).toBe('/watch/abc?t=86400')
    expect(watchEpisodePath('abc', 999999)).toBe('/watch/abc?t=86400')
  })
  it('ignores NaN and Infinity', () => {
    expect(watchEpisodePath('abc', NaN)).toBe('/watch/abc')
    expect(watchEpisodePath('abc', Infinity)).toBe('/watch/abc')
  })
  it('encodes the id', () => {
    expect(watchEpisodePath('a/b?c', 5)).toBe('/watch/a%2Fb%3Fc?t=5')
  })
})

describe('startSecondsParam', () => {
  it('reads a plain number of seconds', () => {
    expect(startSecondsParam('90')).toBe(90)
    expect(startSecondsParam('86400')).toBe(86400)
  })
  it('is null for anything else', () => {
    expect(startSecondsParam(null)).toBeNull()
    expect(startSecondsParam('')).toBeNull()
    expect(startSecondsParam('1h')).toBeNull()
    expect(startSecondsParam('0')).toBeNull()
    expect(startSecondsParam('99999999')).toBeNull()
    expect(startSecondsParam('999999')).toBeNull()
    expect(startSecondsParam('-5')).toBeNull()
    expect(startSecondsParam('1.5')).toBeNull()
  })
})

describe('episodeState', () => {
  const p = (position: number, duration: number, done = false) => ({ position, duration, at: 1, done })
  it('is new without progress', () => {
    expect(episodeState(undefined, 600)).toEqual({ state: 'new' })
  })
  it('is played when done', () => {
    expect(episodeState(p(10, 600, true), 600)).toEqual({ state: 'played' })
  })
  it('is new when barely started or the length is unknown', () => {
    expect(episodeState(p(0.5, 600), 600)).toEqual({ state: 'new' })
    expect(episodeState(p(30, 0), null)).toEqual({ state: 'new' })
  })
  it('gives the seconds left and the fraction', () => {
    expect(episodeState(p(150, 600), 9999)).toEqual({ state: 'progress', leftSeconds: 450, fraction: 0.25 })
  })
  it('uses the episode duration when progress has none', () => {
    expect(episodeState(p(300, 0), 600)).toEqual({ state: 'progress', leftSeconds: 300, fraction: 0.5 })
  })
  it('never goes below 0 left or above 1', () => {
    expect(episodeState(p(700, 600), 600)).toEqual({ state: 'progress', leftSeconds: 0, fraction: 1 })
  })
})

describe('formatMinutes', () => {
  it('says minutes and hours', () => {
    expect(formatMinutes(10)).toBe('under 1 min')
    expect(formatMinutes(0)).toBe('under 1 min')
    expect(formatMinutes(60)).toBe('1 min')
    expect(formatMinutes(42 * 60)).toBe('42 min')
    expect(formatMinutes(3600)).toBe('1 h')
    expect(formatMinutes(65 * 60)).toBe('1 h 5 min')
  })
})

describe('podcastQueryKind', () => {
  it('knows a YouTube link', () => {
    expect(podcastQueryKind('https://www.youtube.com/playlist?list=PLabc')).toBe('link')
    expect(podcastQueryKind('  youtube.com/playlist?list=PLabc ')).toBe('link')
    expect(podcastQueryKind('https://music.youtube.com/playlist?list=PLabc')).toBe('link')
    expect(podcastQueryKind('https://youtu.be/abc')).toBe('link')
  })
  it('searches for plain words', () => {
    expect(podcastQueryKind('deep talks')).toBe('search')
    expect(podcastQueryKind('youtube')).toBe('search')
    expect(podcastQueryKind('https://example.com/youtube.com/x')).toBe('search')
  })
})
