import { describe, expect, it } from 'vitest'
import type { StreamUrl } from '../types'
import {
  exactLength, fitsOnPhone, formatBytes, isAppleMobile, pickPhoneStreams, pieceRange, batchProgress, listProgress, serverProgress, pickSongAudio, progressOf, qualitySavings, savedSongsOf, sections, songBytes, SONG_QUALITY_INFO, spaceSummary, totalSize,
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

describe('the "On this device" page', () => {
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

  it('keeps saved podcast episodes out of Songs and in their own list', () => {
    const s = sections([
      item({ key: 'a', kind: 'song', addedAt: 1 }),
      item({ key: 'b', kind: 'song', source: 'podcast', addedAt: 2 }),
      item({ key: 'c', kind: 'song', source: 'podcast', status: 'downloading', addedAt: 3 }),
    ])
    expect(s.songs.map(i => i.key)).toEqual(['a'])
    expect(s.podcasts.map(i => i.key)).toEqual(['b'])
    expect(s.inProgress.map(i => i.key)).toEqual(['c'])
  })

  it('shows progress and sizes in everyday units', () => {
    expect(progressOf(item({ status: 'downloading', bytes: 25, total: 100 }))).toBe(0.25)
    expect(progressOf(item({ status: 'preparing', bytes: 0, total: 0 }))).toBe(0)
    expect(progressOf(item({ status: 'done' }))).toBe(1)
  })

  it('splits a video into the server half and the copy half', () => {
    const preparing = item({ kind: 'video', status: 'preparing', preparedBytes: 30, preparedTotal: 60 })
    expect(serverProgress(preparing)).toBe(0.5)
    expect(progressOf(preparing)).toBe(0.25)
    expect(serverProgress(item({ kind: 'video', status: 'preparing', preparedBytes: 30 }))).toBeNull()
    const copying = { kind: 'video' as const, status: 'downloading' as const, preparedBytes: 60, preparedTotal: 60 }
    expect(progressOf(item(copying))).toBe(0.5)
    expect(progressOf(item({ ...copying, bytes: 50, total: 100 }))).toBe(0.75)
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

describe('song quality', () => {
  const m4a = (bitrate: number, extra: Partial<StreamUrl> = {}): StreamUrl =>
    ({ url: `https://a/${bitrate}`, quality: `${bitrate}kbps`, format: 'M4A', isVideoOnly: false, codec: 'mp4a.40.2', bitrate, ...extra })

  it('normal picks the best AAC, never Opus even when bigger', () => {
    expect(pickSongAudio({ audioStreams: [opus, m4a(48), m4a(128)] }, 'normal', [])?.bitrate).toBe(128)
  })

  it('data saver picks the smallest AAC', () => {
    expect(pickSongAudio({ audioStreams: [m4a(128), opus, m4a(48)] }, 'saver', [])?.bitrate).toBe(48)
  })

  it('data saver keeps your language on dubbed videos', () => {
    const streams = [
      m4a(128, { audioLanguage: 'fr', audioTrackType: 'DUBBED' }), m4a(48, { audioLanguage: 'fr', audioTrackType: 'DUBBED' }),
      m4a(128, { audioLanguage: 'en', audioTrackType: 'ORIGINAL' }), m4a(30, { audioLanguage: 'en', audioTrackType: 'ORIGINAL' }),
    ]
    const saver = pickSongAudio({ audioStreams: streams }, 'saver', ['fr'])
    expect([saver?.audioLanguage, saver?.bitrate]).toEqual(['fr', 48])
  })

  it('falls back to what YouTube has: normal when there is no smaller one, Opus when there is no AAC', () => {
    expect(pickSongAudio({ audioStreams: [m4a(128)] }, 'saver', [])?.bitrate).toBe(128)
    expect(pickSongAudio({ audioStreams: [opus] }, 'saver', [])?.codec).toBe('opus')
  })
})

describe('download progress', () => {
  const song = (id: string, extra: Partial<OfflineItem>) => item({ key: offlineKey(1, 'song', id), id, ...extra })

  it("shows the downloads as one number that doesn't go backwards as songs finish", () => {
    const before = [
      song('old', { status: 'done', addedAt: 1, finishedAt: 5 }), // saved earlier: not part of this batch
      song('a', { status: 'downloading', addedAt: 10, bytes: 50, total: 100 }),
      song('b', { status: 'queued', addedAt: 11 }),
    ]
    expect(batchProgress(before)).toEqual({ active: 2, finished: 0, progress: 0.25 })
    const after = [before[0], song('a', { status: 'done', addedAt: 10, finishedAt: 20 }), song('b', { status: 'queued', addedAt: 11 })]
    expect(batchProgress(after)).toEqual({ active: 1, finished: 1, progress: 0.5 })
  })

  it('leaves out failed downloads, and is done when nothing is left', () => {
    const items = [song('a', { status: 'failed', addedAt: 1 }), song('b', { status: 'downloading', addedAt: 2, bytes: 1, total: 4 })]
    expect(batchProgress(items).progress).toBe(0.25)
    expect(batchProgress([song('a', { status: 'failed' })])).toEqual({ active: 0, finished: 0, progress: 1 })
  })

  it("shows how far a playlist's download is", () => {
    const items = Object.fromEntries([
      song('a', { status: 'done' }), song('b', { status: 'downloading', bytes: 1, total: 2 }), song('c', { status: 'failed' }),
    ].map(i => [i.key, i]))
    const list = { key: listKey(1, '/p'), owner: 1, id: '/p', label: 'Playlist', title: 'P', trackIds: ['a', 'b', 'c', 'd'], addedAt: 0 }
    expect(listProgress(list, items)).toEqual({ saved: 1, coming: 1, progress: 0.75 })
  })
})

describe('space on the phone', () => {
  it('shows what the phone lets this app use', () => {
    expect(spaceSummary(190e6, { usage: 200e6, quota: 10.9e9 })).toEqual({
      text: 'Using 190 MB of about 10.9 GB this app may use', share: 200e6 / 10.9e9, why: null,
    })
  })

  it("says why there's no limit on an address that isn't https (the phone won't tell)", () => {
    const summary = spaceSummary(5e6, null, false)
    expect(summary.text).toBe('Using 5 MB · limit not shown here')
    expect(summary.share).toBeNull()
    expect(summary.why).toMatch(/secure \(https\) address/)
  })

  it("says the browser doesn't tell when it's https but there's still no number", () => {
    expect(spaceSummary(5e6, { usage: 1 }, true).why).toMatch(/doesn't say/)
  })
})

describe('song audio quality labels', () => {
  it('names each choice by its real audio quality', () => {
    expect(SONG_QUALITY_INFO.normal).toEqual({ name: 'High', kbps: 128, mbPerMinute: 1 })
    expect(SONG_QUALITY_INFO.saver).toEqual({ name: 'Low', kbps: 48, mbPerMinute: 0.4 })
  })
})

describe('space saved by Low song quality', () => {
  it('works out sizes from the real audio quality', () => {
    expect(songBytes(60, 'normal')).toBe(960_000) // 128 kbps: about 1 MB a minute
    expect(songBytes(60, 'saver')).toBe(360_000) // 48 kbps
  })

  it('uses a typical 3½-minute song when nothing is saved yet', () => {
    const s = qualitySavings([])
    expect(s.perSong).toBe(songBytes(210, 'normal') - songBytes(210, 'saver')) // 2.1 MB
    expect(formatBytes(s.perSong)).toBe('2 MB')
    expect(formatBytes(s.per100)).toBe('210 MB')
    expect(s.highSongs).toBe(0)
  })

  it('goes by your saved songs: their length, and what they would take at Low', () => {
    const songs = [
      item({ duration: 180, songQuality: 'normal' }),
      item({ duration: 240 }), // saved before the choice existed: High
      item({ duration: 300, songQuality: 'saver' }), // already Low: no saving left
      item({ duration: 999, status: 'downloading' }), // not saved yet
      item({ kind: 'video', duration: 999 }),
    ]
    const s = qualitySavings(songs)
    expect(s.perSong).toBe(songBytes(240, 'normal') - songBytes(240, 'saver'))
    expect(s.highSongs).toBe(2)
    expect(s.highBytes).toBe(songBytes(420, 'normal'))
    expect(s.lowBytes).toBe(songBytes(420, 'saver'))
  })
})
