/// <reference types="vite/client" />
import { describe, expect, it } from 'vitest'
import {
  getPlayableHlsQualities, isHlsSource, normalizePreferredQuality, pickDefaultStream,
  pickDownloadStreams, pickPreferredHlsLevel, pickStartStream, pickProgressiveFallback, proxyMediaUrl, watchPath,
} from './playback'
import type { StreamModel, StreamUrl } from '../types'
import watchSource from '../features/video/watch/useWatchSource.ts?raw'

const v = (quality: string, over: Partial<StreamUrl> = {}): StreamUrl => ({
  url: `https://v/${quality}${over.isVideoOnly ? '-vo' : ''}`, quality, format: 'MPEG_4', isVideoOnly: false, ...over,
})
const a = (over: Partial<StreamUrl> = {}): StreamUrl => ({
  url: 'https://a/audio', quality: '128kbps', format: 'M4A', isVideoOnly: false, audioTrackType: 'ORIGINAL', ...over,
})
const stream = (over: Partial<StreamModel> = {}): StreamModel => ({
  id: 'x', title: 'T', uploader: 'U', uploaderUrl: '', duration: 60,
  videoStreams: [], audioStreams: [], subtitles: [], relatedVideos: [],
  service: 'youtube', thumbnailUrl: '', ...over,
})

describe('links', () => {
  it('watch pages use the id for YouTube and the full link otherwise', () => {
    expect(watchPath({ id: 'abc' })).toBe('/watch/abc')
    // Archive VODs: "<source>:<key>", the key's slashes stay
    expect(watchPath({ id: 'wubby:dec_2026/14_no title_1797241213_000.mp4', service: 'archive', url: '' }))
      .toBe('/archive/wubby/dec_2026/14_no%20title_1797241213_000.mp4')
    expect(watchPath({ id: 'abc', service: 'youtube' })).toBe('/watch/abc')
    expect(watchPath({ id: 'abc', url: 'https://soundcloud.com/a/b' })).toBe('/watch?url=https%3A%2F%2Fsoundcloud.com%2Fa%2Fb')
  })

  it('media goes through the proxy, once', () => {
    expect(proxyMediaUrl('https://cdn/x.mp4')).toBe('/api/proxy?url=https%3A%2F%2Fcdn%2Fx.mp4')
    expect(proxyMediaUrl('https://cdn/x.mp4', 'My video: part 1!')).toContain('&title=My_video__part_1_')
    expect(proxyMediaUrl('/api/proxy?url=a')).toBe('/api/proxy?url=a')
    expect(proxyMediaUrl('')).toBe('')
  })

  it('HLS is recognised by format or link', () => {
    expect(isHlsSource('https://x/master.m3u8')).toBe(true)
    expect(isHlsSource('https://x/play', 'HLS_M3U8')).toBe(true)
    expect(isHlsSource('https://x/video.mp4', 'MPEG_4')).toBe(false)
  })
})

describe('quality preference', () => {
  it('normalizes "auto" and blanks', () => {
    expect(normalizePreferredQuality(null)).toBe('auto')
    expect(normalizePreferredQuality(' Auto ')).toBe('auto')
    expect(normalizePreferredQuality(' 720p ')).toBe('720p')
  })
})

describe('HLS levels', () => {
  const levels = [
    { height: 1080, levelIndex: 4 },
    { height: 360, levelIndex: 0 },
    { height: 720, levelIndex: 2 },
    { height: 720, levelIndex: 3 },
    { height: 480, levelIndex: 1, supported: false },
    { height: 0, levelIndex: 9 },
  ]

  it('lists each playable height once, lowest first', () => {
    expect(getPlayableHlsQualities(levels)).toEqual([
      { height: 360, levelIndex: 0 }, { height: 720, levelIndex: 2 }, { height: 1080, levelIndex: 4 },
    ])
  })

  it('picks the preferred height, else the next lower, else the lowest', () => {
    expect(pickPreferredHlsLevel(levels, '720p')).toBe(2)
    expect(pickPreferredHlsLevel(levels, '900p')).toBe(2)
    expect(pickPreferredHlsLevel(levels, '144p')).toBe(0)
    expect(pickPreferredHlsLevel(levels, 'auto')).toBe(-1)
    expect(pickPreferredHlsLevel([], '720p')).toBe(-1)
  })
})

describe('progressive streams', () => {
  const s = stream({
    videoStreams: [v('360p'), v('720p'), v('1080p', { isVideoOnly: true }), v('480p', { url: 'https://x/a.m3u8' })],
    audioStreams: [a()],
  })

  it('uses the preferred quality or the next lower one with sound', () => {
    expect(pickProgressiveFallback(s, '720p')?.quality).toBe('720p')
    expect(pickProgressiveFallback(s, '1080p')?.quality).toBe('720p') // 1080p has no sound
    expect(pickProgressiveFallback(s, '480p')?.quality).toBe('360p')  // 480p is HLS
    expect(pickProgressiveFallback(s, 'auto')?.quality).toBe('360p')
  })

  it('falls back to audio when there is no video', () => {
    expect(pickProgressiveFallback(stream({ audioStreams: [a()] }), '720p')?.url).toBe('https://a/audio')
    expect(pickProgressiveFallback(stream(), '720p')).toBeNull()
  })
})

describe('downloads', () => {
  it('pairs a video-only stream with audio', () => {
    const s = stream({ videoStreams: [v('1080p', { isVideoOnly: true }), v('360p')], audioStreams: [a()] })
    const picked = pickDownloadStreams(s, '1080p')
    expect(picked.video?.quality).toBe('1080p')
    expect(picked.audio?.url).toBe('https://a/audio')
  })

  it("doesn't add audio to a stream that already has it", () => {
    const s = stream({ videoStreams: [v('720p'), v('720p', { isVideoOnly: true })], audioStreams: [a()] })
    const picked = pickDownloadStreams(s, '720p')
    expect(picked.video?.isVideoOnly).toBe(false)
    expect(picked.audio).toBeNull()
  })

  it('skips video-only streams when there is no audio to add', () => {
    const s = stream({ videoStreams: [v('1080p', { isVideoOnly: true }), v('360p')] })
    expect(pickDownloadStreams(s, '1080p').video?.quality).toBe('360p')
  })
})

describe('default stream', () => {
  it('prefers HLS for YouTube, keeping a progressive fallback', () => {
    const picked = pickDefaultStream(stream({ hlsUrl: 'https://x/master.m3u8', videoStreams: [v('360p')] }), '720p')
    expect(picked).toMatchObject({ useHls: true, hlsUrl: 'https://x/master.m3u8' })
    expect(picked.stream?.quality).toBe('360p')
  })

  it('plays audio-only services such as SoundCloud', () => {
    const picked = pickDefaultStream(stream({ service: 'soundcloud', audioStreams: [a({ url: 'https://sc/a.mp3' })] }), '720p')
    expect(picked).toMatchObject({ useHls: false, hlsUrl: null })
    expect(picked.stream?.url).toBe('https://sc/a.mp3')
  })

  it('uses HLS when that is all there is, and nothing when there is nothing', () => {
    expect(pickDefaultStream(stream({ service: 'peertube', hlsUrl: 'https://p/m.m3u8' }), '720p'))
      .toEqual({ stream: null, useHls: true, hlsUrl: 'https://p/m.m3u8' })
    expect(pickDefaultStream(stream({ service: 'peertube' }), '720p').stream).toBeNull()
  })
})

describe('what a newly opened video starts with', () => {
  const english = a({ url: 'https://a/en', audioLanguage: 'en' })
  const french = a({ url: 'https://a/fr', audioLanguage: 'fr', audioTrackType: 'DUBBED' })
  const hls = stream({ hlsUrl: 'https://h/master.m3u8', videoStreams: [v('720p')], audioStreams: [english, french] })
  const mp4 = stream({ videoStreams: [v('720p')], audioStreams: [english, french] })
  const prefs = { preferredQuality: '720p', backgroundAudio: true, audioLanguages: ['fr'] }

  it('background audio: the sound only, in the preferred language, for HLS and MP4 videos', () => {
    for (const s of [hls, mp4]) {
      expect(pickStartStream(s, prefs)).toEqual({ stream: french, useHls: false, hlsUrl: null })
    }
  })
  it('off, or with no separate sound, the usual pick', () => {
    expect(pickStartStream(hls, { ...prefs, backgroundAudio: false })).toEqual(pickDefaultStream(hls, '720p'))
    const silent = stream({ videoStreams: [v('720p')] })
    expect(pickStartStream(silent, prefs)).toEqual(pickDefaultStream(silent, '720p'))
  })
  it('is what the Watch page uses on load', () => {
    expect(watchSource).toContain('pickStartStream(stream, {')
    expect(watchSource).toContain('backgroundAudio: useAppStore.getState().backgroundAudioMode')
  })
})
