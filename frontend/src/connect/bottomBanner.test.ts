import { describe, expect, it } from 'vitest'
import { isVideoRoute, pickBottomBanner } from './bottomBanner'

const base = { hasTrack: true, nowPlayingOpen: false, videoRoute: false, connectBar: null, videoPlayback: false } as const

describe('one bottom banner', () => {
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
