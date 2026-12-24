import { describe, expect, it, vi } from 'vitest'
import { progressPayload, resumePosition } from './useWatchProgress'
import { continueWatching } from '../features/archive/ArchivePicker'
import { filterVods, latestArchiveVod } from '../features/archive/ArchiveList'
import { formatBytes, vlcStreamLink, isIos, prefersNativeHls } from '../features/archive/ArchivePlayer'
import { copyText } from '../utils/copyText'
import type { HistoryModel } from '../types'
import type { ArchiveVodModel } from '../features/archive/types'

describe('resumePosition', () => {
  it('resumes from the saved second', () => {
    expect(resumePosition({ watchedSeconds: 273 }, 3600)).toBe(273)
    expect(resumePosition({ watchedSeconds: 273 }, undefined)).toBe(273)
    expect(resumePosition({ watchedSeconds: 273 }, 0)).toBe(273)
  })
  it('starts over for nothing saved, the first 10 seconds, or a video watched to the end', () => {
    expect(resumePosition(undefined, 3600)).toBeNull()
    expect(resumePosition({ watchedSeconds: 10 }, 3600)).toBeNull()
    expect(resumePosition({ watchedSeconds: -1 }, 3600)).toBeNull()
    expect(resumePosition({ watchedSeconds: 3590 }, 3600)).toBeNull()
    expect(resumePosition({ watchedSeconds: 3584 }, 3600)).toBe(3584)
  })
})

describe('progressPayload', () => {
  it('saves whole seconds under the video id with its service', () => {
    const payload = progressPayload(
      { key: 'wubby:dec_2026/14_x.mp4', title: 'T', uploader: 'U', thumbnailUrl: '', duration: 100, service: 'archive' }, 41.9)
    expect(payload).toEqual({
      videoId: 'wubby:dec_2026/14_x.mp4', title: 'T', uploader: 'U', thumbnailUrl: '', duration: 100,
      watchedSeconds: 41, service: 'archive',
    })
  })
})

const entry = (over: Partial<HistoryModel>): HistoryModel => ({
  id: 1, videoId: 'wubby:a.mp4', title: 'T', uploader: 'U', thumbnailUrl: '', duration: 1000,
  watchedAt: '2026-12-14T10:00:00', watchedSeconds: 100, service: 'archive', url: '', ...over,
})

describe('continueWatching', () => {
  it('lists unfinished archive VODs, newest first', () => {
    const list = continueWatching([
      entry({ id: 1, videoId: 'wubby:old.mp4', watchedAt: '2026-12-01T10:00:00' }),
      entry({ id: 2, videoId: 'wubby:new.mp4', watchedAt: '2026-12-14T10:00:00' }),
      entry({ id: 3, videoId: 'wubby:done.mp4', watchedSeconds: 990 }),
      entry({ id: 4, videoId: 'abc123', service: 'youtube' }),
      entry({ id: 5, videoId: 'nocolon', service: 'archive' }),
    ])
    expect(list.map(e => e.videoId)).toEqual(['wubby:new.mp4', 'wubby:old.mp4'])
  })
})

const vod = (title: string, date: string, original?: string): ArchiveVodModel => ({
  video: { id: title, title, uploader: 'U', uploaderUrl: '', duration: 0, viewCount: 0, uploadDate: date, thumbnailUrl: '', isLive: false, url: '', service: 'archive' },
  key: title, originalTitle: original, sizeBytes: 0,
})

describe('filterVods', () => {
  const vods = [vod('Bloodbath', '2026-12-14'), vod('Cop Slop', '2025-10-08', 'Sources say he got stuck'), vod('Stream — 1 Jan 2024', '2024-01-01')]
  it('filters by year and by title or original title', () => {
    expect(filterVods(vods, '2025', '').map(v => v.key)).toEqual(['Cop Slop'])
    expect(filterVods(vods, null, 'BLOOD').map(v => v.key)).toEqual(['Bloodbath'])
    expect(filterVods(vods, null, 'got stuck').map(v => v.key)).toEqual(['Cop Slop'])
    expect(filterVods(vods, '2024', 'blood')).toEqual([])
    expect(filterVods(vods, null, '  ')).toHaveLength(3)
  })
})

describe('latestArchiveVod', () => {
  it('skips uploads that are not on the archive, so Latest always opens an archive file', () => {
    const lost = { ...vod('Lost', '2026-12-20'), notOnArchive: true }
    expect(latestArchiveVod([lost, vod('Real', '2026-12-14')])?.key).toBe('Real')
    expect(latestArchiveVod([lost])).toBeUndefined()
  })
})

describe('formatBytes', () => {
  it('shows GB for big files', () => {
    expect(formatBytes(38768212400)).toBe('36.1 GB')
    expect(formatBytes(0)).toBe('')
  })
})

describe('archive VLC link', () => {
  it('encodes the signed url', () => {
    expect(vlcStreamLink('https://h/a b.mp4?x=1&y=2')).toBe(
      'vlc-x-callback://x-callback-url/stream?url=https%3A%2F%2Fh%2Fa%20b.mp4%3Fx%3D1%26y%3D2')
  })
  it('detects iPhone and iPadOS, not desktop', () => {
    expect(isIos({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)', platform: 'iPhone', maxTouchPoints: 5 })).toBe(true)
    expect(isIos({ userAgent: 'Mozilla/5.0 (Macintosh)', platform: 'MacIntel', maxTouchPoints: 5 })).toBe(true)
    expect(isIos({ userAgent: 'Mozilla/5.0 (Macintosh)', platform: 'MacIntel', maxTouchPoints: 0 })).toBe(false)
    expect(isIos({ userAgent: 'Mozilla/5.0 (Windows NT 10.0)', platform: 'Win32', maxTouchPoints: 0 })).toBe(false)
  })
})

describe('prefersNativeHls', () => {
  const nav = (userAgent: string, platform = 'Win32', maxTouchPoints = 0) => ({ userAgent, platform, maxTouchPoints })
  it('is on for iPhone, iPad and desktop Safari only', () => {
    expect(prefersNativeHls(nav('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) AppleWebKit/605 Version/17.0 Mobile Safari/604.1', 'iPhone', 5))).toBe(true)
    expect(prefersNativeHls(nav('Mozilla/5.0 (iPhone) CriOS/120 Safari/604.1', 'iPhone', 5))).toBe(true) // every iOS browser is WebKit
    expect(prefersNativeHls(nav('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605 Version/17.0 Safari/605.1.15', 'MacIntel'))).toBe(true)
    expect(prefersNativeHls(nav('Mozilla/5.0 (Macintosh) AppleWebKit/537 Chrome/126 Safari/537.36', 'MacIntel'))).toBe(false)
    expect(prefersNativeHls(nav('Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537 Chrome/126 Edg/126 Safari/537.36'))).toBe(false)
    expect(prefersNativeHls(nav('Mozilla/5.0 (Linux; Android 14) AppleWebKit/537 Chrome/126 Mobile Safari/537.36', 'Linux armv8l', 5))).toBe(false)
  })
})

describe('copyText', () => {
  it('uses the clipboard API when it works', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    expect(await copyText('https://x/y')).toBe(true)
    expect(writeText).toHaveBeenCalledWith('https://x/y')
    vi.unstubAllGlobals()
  })
  it('falls back to selecting a textarea when the clipboard API refuses', async () => {
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) } })
    const exec = vi.fn().mockReturnValue(true)
    const area = { value: '', setAttribute: vi.fn(), style: {}, focus: vi.fn(), select: vi.fn(), setSelectionRange: vi.fn() }
    vi.stubGlobal('document', {
      createElement: () => area,
      body: { appendChild: vi.fn(), removeChild: vi.fn() },
      execCommand: exec,
    })
    expect(await copyText('https://x/y')).toBe(true)
    expect(area.value).toBe('https://x/y')
    expect(exec).toHaveBeenCalledWith('copy')
    vi.unstubAllGlobals()
  })
})
