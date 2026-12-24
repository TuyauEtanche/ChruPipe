import { describe, expect, it } from 'vitest'
import { isVideoRoute, musicJustStarted, pickBottomBanner } from './bottomBanner'

const base = { hasTrack: true, nowPlayingOpen: false, videoRoute: false, connectBar: null, videoPlayback: false, lastStarted: null } as const

describe('one bottom banner', () => {
  it('the most recently started player wins', () => {
    expect(pickBottomBanner({ ...base, videoRoute: true, lastStarted: 'music' })).toBe('music')
    expect(pickBottomBanner({ ...base, connectBar: 'here', videoPlayback: true, lastStarted: 'music' })).toBe('music')
    expect(pickBottomBanner({ ...base, connectBar: 'here', lastStarted: 'video' })).toBe('connect')
    expect(pickBottomBanner({ ...base, lastStarted: 'video' })).toBeNull()
  })
  it('shows music when nothing else plays', () => {
    expect(pickBottomBanner(base)).toBe('music')
    expect(pickBottomBanner({ ...base, connectBar: 'idle' })).toBe('music')
  })
  it('hides music on a video page, even with a track loaded', () => {
    expect(pickBottomBanner({ ...base, videoRoute: true })).toBeNull()
    expect(pickBottomBanner({ ...base, videoRoute: true, connectBar: 'here' })).toBe('connect')
  })
  it('video playback reported by the connection bar replaces music', () => {
    expect(pickBottomBanner({ ...base, connectBar: 'remotePlaying', videoPlayback: true })).toBe('connect')
  })
  it('falls back to the connection bar without a track', () => {
    expect(pickBottomBanner({ ...base, hasTrack: false, connectBar: 'idle' })).toBe('connect')
    expect(pickBottomBanner({ ...base, nowPlayingOpen: true, connectBar: 'idle' })).toBe('connect')
  })
  it('knows the video routes', () => {
    expect(isVideoRoute('/watch/abc')).toBe(true)
    expect(isVideoRoute('/archive/twitch/x/y')).toBe(true)
    expect(isVideoRoute('/archive/twitch')).toBe(false)
    expect(isVideoRoute('/downloads/5/play')).toBe(true)
    expect(isVideoRoute('/offline/video/5')).toBe(true)
    expect(isVideoRoute('/music')).toBe(false)
  })
})

describe('music just started', () => {
  const track = (id: string) => ({ id, title: id, artist: '', duration: 1, thumbnailUrl: '' })
  const idle = { playing: false, loading: false, queue: [track('a'), track('b')], index: 0 }

  it('counts from the tap, while the song is still loading (or never manages to)', () => {
    expect(musicJustStarted({ ...idle, loading: true }, idle)).toBe(true)
    expect(musicJustStarted({ ...idle, playing: true }, idle)).toBe(true)
  })
  it('counts a tap on another song while the first one is still loading', () => {
    expect(musicJustStarted({ ...idle, loading: true, index: 1 }, { ...idle, loading: true })).toBe(true)
  })
  it('does not take the bottom back from a video when nothing new was started', () => {
    expect(musicJustStarted(idle, idle)).toBe(false)
    expect(musicJustStarted({ ...idle, loading: true }, { ...idle, loading: true })).toBe(false)
    expect(musicJustStarted(idle, { ...idle, loading: true })).toBe(false)
    expect(musicJustStarted({ ...idle, index: 1 }, idle)).toBe(false)
  })
})
