import { describe, expect, it } from 'vitest'
import type { StreamUrl } from '../../types'
import { MAX_DRIFT_S, pickEpisodeVideo, syncPlan, type SyncInput } from './episodeVideo'

const v = (quality: string, over: Partial<StreamUrl> = {}): StreamUrl => ({
  url: `https://x/${quality}`, quality, format: 'MPEG_4', isVideoOnly: true, codec: 'avc1.4d401f', ...over,
})

describe('pickEpisodeVideo', () => {
  it('takes the biggest video-only MP4 up to 480p', () => {
    expect(pickEpisodeVideo({ videoStreams: [v('1080p'), v('480p'), v('360p'), v('240p')] })?.quality).toBe('480p')
    expect(pickEpisodeVideo({ videoStreams: [v('720p'), v('360p'), v('144p')] })?.quality).toBe('360p')
  })
  it('prefers video-only over a normal MP4 (no second copy of the sound)', () => {
    const picked = pickEpisodeVideo({ videoStreams: [v('360p', { isVideoOnly: false }), v('240p')] })
    expect(picked?.isVideoOnly).toBe(true)
    expect(picked?.quality).toBe('240p')
  })
  it('falls back to a normal MP4 when there is no video-only one', () => {
    expect(pickEpisodeVideo({ videoStreams: [v('360p', { isVideoOnly: false })] })?.quality).toBe('360p')
  })
  it('takes the smallest one when all are bigger than 480p', () => {
    expect(pickEpisodeVideo({ videoStreams: [v('1080p'), v('720p')] })?.quality).toBe('720p')
  })
  it('skips WebM, non-H.264 codecs and HLS', () => {
    expect(pickEpisodeVideo({ videoStreams: [
      v('480p', { format: 'WEBM', codec: 'vp9' }),
      v('360p', { codec: 'av01.0.05M.08' }),
      v('360p', { format: 'M3U8', url: 'https://x/a.m3u8' }),
    ] })).toBeNull()
  })
  it('is null with nothing usable (an audio-only episode)', () => {
    expect(pickEpisodeVideo({ videoStreams: [] })).toBeNull()
  })
})

describe('syncPlan', () => {
  const base: SyncInput = {
    audioTime: 100, audioPlaying: true, audioRate: 1,
    videoTime: 100, videoPaused: false, videoRate: 1, visible: true, duration: 3600,
  }
  it('does nothing when the video already follows the audio', () => {
    expect(syncPlan(base)).toEqual({})
  })
  it('tolerates a small drift, jumps on a big one', () => {
    expect(syncPlan({ ...base, videoTime: 100 + MAX_DRIFT_S - 0.1 })).toEqual({})
    expect(syncPlan({ ...base, videoTime: 90 })).toEqual({ seekTo: 100 })
    expect(syncPlan({ ...base, videoTime: 130 })).toEqual({ seekTo: 100 })
  })
  it('starts the video with the audio and stops it with the audio', () => {
    expect(syncPlan({ ...base, videoPaused: true })).toEqual({ play: true })
    expect(syncPlan({ ...base, audioPlaying: false })).toEqual({ pause: true })
    expect(syncPlan({ ...base, audioPlaying: false, videoPaused: true })).toEqual({})
  })
  it('follows the speed', () => {
    expect(syncPlan({ ...base, audioRate: 1.5 })).toEqual({ rate: 1.5 })
  })
  it('after an iPhone paused the video on lock: catches up and plays on unlock', () => {
    // locked: the page is hidden, the audio ran on 5 minutes, the video stands still
    const locked = { ...base, audioTime: 400, videoTime: 100, videoPaused: true, visible: false }
    expect(syncPlan(locked)).toEqual({})
    expect(syncPlan({ ...locked, visible: true })).toEqual({ seekTo: 400, play: true })
  })
  it('a seek in the audio moves the video', () => {
    expect(syncPlan({ ...base, audioTime: 1500 })).toEqual({ seekTo: 1500 })
  })
  it('stays inside the length of the episode', () => {
    expect(syncPlan({ ...base, audioTime: 3700, videoTime: 3000 })).toEqual({ seekTo: 3599.75 })
    expect(syncPlan({ ...base, audioTime: -5, videoTime: 50 })).toEqual({ seekTo: 0 })
  })
})
