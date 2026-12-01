import { describe, expect, it } from 'vitest'
import type { StreamUrl } from '../types'
import {
  exactLength, fitsOnPhone, formatBytes, isAppleMobile, pickPhoneStreams, pieceRange, progressOf, savedSongsOf, sections, totalSize,
} from './helpers'
import { listKey, offlineKey, type OfflineItem } from './types'

const v = (quality: string, codec: string | null, extra: Partial<StreamUrl> = {}): StreamUrl => ({
  url: `https://v/${quality}-${codec}`, quality, format: 'MPEG_4', isVideoOnly: true, codec, ...extra,
})
const aac: StreamUrl = { url: 'https://a/aac', quality: '128kbps', format: 'M4A', isVideoOnly: false, codec: 'mp4a.40.2', bitrate: 128 }
const opus: StreamUrl = { url: 'https://a/opus', quality: '160kbps', format: 'WEBMA_OPUS', isVideoOnly: false, codec: 'opus', bitrate: 160 }

function item(extra: Partial<OfflineItem>): OfflineItem {
  return {
    key: 'k', kind: 'song', id: 'x', owner: 1, title: 'T', artist: 'A', duration: 1, thumbnailUrl: '',
    status: 'done', bytes: 0, total: 0, pieces: 0, mimeType: '', addedAt: 0, attempts: 0, ...extra,
  }
}

describe('downloading in pieces', () => {
  it('asks for the next piece', () => {
    expect(pieceRange(0, 1024)).toBe('bytes=0-1023')
    expect(pieceRange(2048, 1024)).toBe('bytes=2048-3071')
  })

  it('reads the whole size from the answer', () => {
    expect(totalSize(206, 'bytes 0-1023/5000', 1024)).toBe(5000)
    expect(totalSize(200, null, 777)).toBe(777) // range ignored: it all came at once
    expect(totalSize(206, 'bytes 0-1023/*', 1024)).toBe(0) // unknown
  })

  it("finds a song's exact length in its link", () => {
    expect(exactLength('https://rr1.googlevideo.com/videoplayback?itag=140&dur=226.413&x=1')).toBe(226.413)
    expect(exactLength('/api/proxy?url=x')).toBe(0)
    expect(exactLength('not a url at all %%%')).toBe(0)
  })
})

describe('videos for an iPhone', () => {
  const stream = {
    videoStreams: [
      v('1080p', 'avc1.640028'), v('720p', 'avc1.4d401f'), v('720p60', 'av01.0.08M.08'),
      v('480p', 'avc1.4d401e'), v('480p', 'vp9', { format: 'WEBM' }),
      v('360p', 'avc1.42001E, mp4a.40.2', { isVideoOnly: false }),
    ],
    audioStreams: [opus, aac],
  }

  it('picks H.264 at the chosen size with AAC sound', () => {
    expect(pickPhoneStreams(stream, '720p', [])).toEqual({ video: stream.videoStreams[1], audio: aac })
    expect(pickPhoneStreams(stream, '480p', [])?.video.quality).toBe('480p')
    expect(pickPhoneStreams(stream, '480p', [])?.video.codec).toBe('avc1.4d401e')
  })

  it("never picks AV1 or VP9, which many iPhones can't play", () => {
    const onlyNew = { videoStreams: [v('720p', 'av01.0.08M.08'), v('480p', 'vp9')], audioStreams: [aac] }
    expect(pickPhoneStreams(onlyNew, '720p', [])).toBeNull()
  })

  it("falls back to YouTube's ready-made MP4 without AAC sound or H.264 picture", () => {
    expect(pickPhoneStreams({ ...stream, audioStreams: [opus] }, '720p', [])).toEqual({ video: stream.videoStreams[5], audio: null })
    const noCodecs = { videoStreams: [v('720p', null), v('360p', null, { isVideoOnly: false })], audioStreams: [aac] }
    expect(pickPhoneStreams(noCodecs, '720p', [])?.video.quality).toBe('360p')
  })
})

describe('the "On this phone" page', () => {
  it('sorts saved things into songs, videos and in progress', () => {
    const items = [
      item({ key: '1', kind: 'song', addedAt: 2 }),
      item({ key: '2', kind: 'video', addedAt: 1 }),
      item({ key: '3', kind: 'song', status: 'downloading', addedAt: 3 }),
      item({ key: '4', kind: 'video', status: 'failed', addedAt: 4 }),
      item({ key: '5', kind: 'song', addedAt: 1 }),
    ]
    const s = sections(items)
    expect(s.songs.map(i => i.key)).toEqual(['5', '1'])
    expect(s.videos.map(i => i.key)).toEqual(['2'])
    expect(s.inProgress.map(i => i.key)).toEqual(['3', '4'])
  })

  it('shows progress and sizes in everyday units', () => {
    expect(progressOf(item({ status: 'downloading', bytes: 25, total: 100 }))).toBe(0.25)
    expect(progressOf(item({ status: 'preparing', bytes: 0, total: 0 }))).toBe(0)
    expect(progressOf(item({ status: 'done' }))).toBe(1)
    expect(formatBytes(4_200_000)).toBe('4 MB')
    expect(formatBytes(1_500_000_000)).toBe('1.5 GB')
    expect(formatBytes(12_000)).toBe('12 KB')
  })

  it('checks there is room before saving', () => {
    expect(fitsOnPhone(100e6, { usage: 0, quota: 1e9 })).toBe(true)
    expect(fitsOnPhone(900e6, { usage: 0, quota: 1e9 })).toBe(false) // leaves too little
    expect(fitsOnPhone(900e6, null)).toBe(true) // unknown: let the phone decide
  })

  it('knows iPhones and iPads (which say they are Macs)', () => {
    expect(isAppleMobile('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X)', 5)).toBe(true)
    expect(isAppleMobile('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5)).toBe(true)
    expect(isAppleMobile('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 0)).toBe(false)
    expect(isAppleMobile('Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 0)).toBe(false)
  })
})

describe('saved albums and playlists', () => {
  it("lists a playlist's saved songs in the playlist's order, leaving out unfinished ones", () => {
    const song = (id: string, status: OfflineItem['status'] = 'done', addedAt = 0) =>
      item({ key: offlineKey(1, 'song', id), id, status, addedAt })
    const items = Object.fromEntries([song('c', 'done', 1), song('a', 'done', 3), song('b', 'downloading', 2)].map(i => [i.key, i]))
    const list = { key: listKey(1, '/p'), owner: 1, id: '/p', label: 'Playlist', title: 'P', trackIds: ['a', 'b', 'c', 'gone'], addedAt: 0 }
    expect(savedSongsOf(list, items).map(i => i.id)).toEqual(['a', 'c'])
    // Another profile's copy of the same song doesn't count
    expect(savedSongsOf({ ...list, owner: 2 }, items)).toEqual([])
  })
})
