import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MusicTrack } from '../types'

const api = vi.hoisted(() => ({
  getStreamById: vi.fn(),
  start: vi.fn(),
  getById: vi.fn(),
  remove: vi.fn(),
}))

vi.mock('../api/client', () => ({
  extractorApi: { getStreamById: api.getStreamById },
  downloadApi: {
    start: api.start,
    getById: api.getById,
    delete: api.remove,
    getPlayUrl: (id: number) => `/api/downloads/${id}/play`,
  },
}))

const sb = vi.hoisted(() => ({ fetch: vi.fn() }))
vi.mock('../api/sponsorblock', () => ({
  ALL_SPONSOR_CATEGORIES: ['sponsor', 'intro'],
  fetchSponsorSegmentsOrThrow: sb.fetch,
}))

import {
  needsSegments, pickNext, removeList, removeSaved, retrySaved, saveList, saveSongs, saveVideo, setOfflineProfile, songsOnlyIn, testing,
} from './downloader'
import { getItem, listLists, putItem, putList, readCover, readFile, resetDatabaseForTests } from './db'
import { refreshOffline, setSongQuality, useOfflineStore } from './useOfflineStore'
import { onSavedSongRemoved } from './removed'
import { listKey, offlineKey, type OfflineItem, type OfflineList } from './types'

const OWNER = 7
const song: MusicTrack = { id: 'song1', title: 'Song', artist: 'Band', duration: 200, thumbnailUrl: '' }
const songKey = offlineKey(OWNER, 'song', 'song1')
const videoKey = offlineKey(OWNER, 'video', 'vid1')

/** A pretend file the fake server serves in ranges */
const FILE = new Uint8Array(2_500_000).map((_, i) => i % 251)

function rangeResponse(_url: string, init?: RequestInit, file = FILE): Response {
  const range = new Headers(init?.headers).get('Range') ?? ''
  const [, from, to] = /bytes=(\d+)-(\d+)/.exec(range) ?? []
  const start = Number(from)
  const end = Math.min(Number(to), file.length - 1)
  return new Response(file.slice(start, end + 1), {
    status: 206,
    headers: { 'content-range': `bytes ${start}-${end}/${file.length}`, 'content-type': 'audio/mp4' },
  })
}

/** Waits for the background work to finish */
async function settle() {
  await vi.waitFor(() => { if (testing.busy()) throw new Error('still working') }, { timeout: 4000, interval: 5 })
}

/** Same bytes as the pretend file (comparing in expect() is slow for this size) */
async function isWholeFile(blob: Blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  return bytes.length === FILE.length && bytes.every((b, i) => b === FILE[i])
}

beforeEach(async () => {
  await resetDatabaseForTests()
  vi.stubGlobal('document', { hidden: true, addEventListener: () => {} })
  useOfflineStore.setState({ owner: OWNER, canSaveVideos: true, items: {}, lists: {}, waiting: {}, loaded: true, songQuality: 'normal' })
  api.getStreamById.mockResolvedValue({
    audioStreams: [{ url: 'https://rr.googlevideo.com/videoplayback?itag=140&dur=201.5', quality: '128kbps', format: 'M4A', isVideoOnly: false, codec: 'mp4a.40.2' }],
    videoStreams: [{ url: 'https://rr.googlevideo.com/v720', quality: '720p', format: 'MPEG_4', isVideoOnly: true, codec: 'avc1.4d401f' }],
  })
  api.remove.mockResolvedValue({})
  sb.fetch.mockResolvedValue([])
})

afterEach(async () => {
  testing.stop()
  await settle()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('saving songs on the phone', () => {
  it('starts over when a publisher file changes between pieces, and gives up after two tries', async () => {
    const other = new Uint8Array(2_600_000).fill(7)
    const item = { ...song, id: 'rss_ads', kind: 'podcast' as const, youtubeId: null }
    const key = offlineKey(OWNER, 'song', 'rss_ads')
    let calls = 0
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('hqdefault')) return new Response('', { status: 404 })
      // The first request gets the old file, all later ones the new one
      return rangeResponse(url, init, ++calls === 1 ? FILE : other)
    }))
    await saveSongs([item])
    await settle()
    let saved = await getItem(key)
    expect(saved?.status).toBe('done')
    expect(saved?.bytes).toBe(other.length)
    expect(new Uint8Array(await (await readFile(saved!)).arrayBuffer()).every(b => b === 7)).toBe(true)

    const removed: string[] = []
    onSavedSongRemoved(id => removed.push(id))
    await removeSaved(key)
    expect(removed).toEqual([item.id])
    let size = 3_000_000
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) =>
      url.includes('hqdefault') ? new Response('', { status: 404 }) : rangeResponse(url, init, new Uint8Array(size++))))
    await saveSongs([item])
    await settle()
    saved = await getItem(key)
    expect(saved?.status).toBe('failed')
    expect(saved?.error).toContain('keeps changing this file')
  })

  it('saves publisher audio through the server route, and a paired episode from its video', async () => {
    const urls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      urls.push(String(url))
      return url.includes('hqdefault') ? new Response('', { status: 404 }) : rangeResponse(url, init)
    }))
    const episode = { ...song, kind: 'podcast' as const }
    await saveSongs([{ ...episode, id: 'rss_only', youtubeId: null }])
    await settle()
    expect(urls).toContain('/api/podcasts/episodes/rss_only/audio')
    expect(api.getStreamById).not.toHaveBeenCalled()

    await saveSongs([{ ...episode, id: 'rss_paired', youtubeId: 'aaaaaaaaaaa' }])
    await settle()
    expect(api.getStreamById.mock.calls.map(c => c[0])).toEqual(['aaaaaaaaaaa'])
  })

  it('saves a song in pieces with its exact length', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('hqdefault')) return new Response('', { status: 404 })
      return rangeResponse(url, init)
    })
    vi.stubGlobal('fetch', fetchMock)

    expect(await saveSongs([song])).toBe(1)
    await settle()

    const saved = await getItem(songKey)
    expect(saved?.status).toBe('done')
    expect(saved?.pieces).toBe(3) // 1 MB pieces
    expect(saved?.duration).toBe(201.5)
    expect(useOfflineStore.getState().items[songKey]?.status).toBe('done')
    expect(await isWholeFile(await readFile(saved!))).toBe(true)
    // Through StaveCast's proxy, never straight to YouTube
    expect(fetchMock.mock.calls.every(([url]) => String(url).startsWith('/api/proxy?url='))).toBe(true)

    // Already there: not saved twice
    expect(await saveSongs([song])).toBe(0)
  })

  it('carries on from the last piece after the connection drops', async () => {
    let calls = 0
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls++
      if (calls === 2) throw new TypeError('Load failed') // no connection
      return rangeResponse(url, init)
    }))
    await saveSongs([song])
    await settle()
    let saved = await getItem(songKey)
    expect(saved?.status).toBe('downloading')
    expect(saved?.pieces).toBe(1)

    await testing.run()
    await settle()
    saved = await getItem(songKey)
    expect(saved?.status).toBe('done')
    expect(await isWholeFile(await readFile(saved!))).toBe(true)
  })

  it('gets a fresh link when the old one expired', async () => {
    let first = true
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (first) { first = false; return new Response('', { status: 403 }) }
      return rangeResponse(url, init)
    }))
    await saveSongs([song])
    await settle()
    expect((await getItem(songKey))?.status).toBe('done')
    expect(api.getStreamById).toHaveBeenCalledTimes(2)
  })

  it('gives up after three tries, keeps nothing, and can try again', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 500 })))
    await saveSongs([song])
    await settle()
    let saved = await getItem(songKey)
    expect(saved?.status).toBe('failed')
    expect(saved?.error).toBe("Couldn't download this song")
    expect(saved?.bytes).toBe(0)

    vi.stubGlobal('fetch', vi.fn(rangeResponse))
    await retrySaved(songKey)
    await settle()
    saved = await getItem(songKey)
    expect(saved?.status).toBe('done')
  })

  it('removing a song deletes it from the phone', async () => {
    vi.stubGlobal('fetch', vi.fn(rangeResponse))
    await saveSongs([song])
    await settle()
    await removeSaved(songKey)
    expect(await getItem(songKey)).toBeUndefined()
    expect(useOfflineStore.getState().items[songKey]).toBeUndefined()
  })
})

describe('downloading faster', () => {
  const songs = ['a', 'b', 'c', 'd'].map(id => ({ ...song, id: `song${id}` }))

  it('downloads two songs at once, never more, and looks each song up only once', async () => {
    let open = 0
    let most = 0
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      open++
      most = Math.max(most, open)
      await new Promise(r => setTimeout(r, 5))
      open--
      return rangeResponse(url, init)
    }))
    await saveSongs(songs)
    await settle()
    for (const s of songs) expect((await getItem(offlineKey(OWNER, 'song', s.id)))?.status).toBe('done')
    expect(most).toBe(2)
    // Links looked up ahead are reused, not fetched twice
    expect(api.getStreamById).toHaveBeenCalledTimes(songs.length)
  })

  it("starting with no connection doesn't freeze the app", async () => {
    // Each worker checks the connection once. A bug once started workers
    // forever when they all stopped at once; this would then count past 2
    // (and the "connection" comes back so the test can't hang).
    let checks = 0
    vi.stubGlobal('navigator', { get onLine() { checks++; return checks > 50 } })
    await testing.run()
    expect(checks).toBe(2)
  })

  it('picks work no one else has, and only one video at a time', () => {
    const it = (key: string, kind: 'song' | 'video', status: OfflineItem['status'] = 'queued') =>
      ({ key, kind, status } as OfflineItem)
    const list = [it('v1', 'video'), it('v2', 'video'), it('s1', 'song', 'done'), it('s2', 'song')]
    expect(pickNext(list, new Map())?.key).toBe('v1')
    expect(pickNext(list, new Map([['v1', 1]]))?.key).toBe('s2') // not a second video
    expect(pickNext(list, new Map([['v1', 1], ['s2', 1]]))).toBeUndefined()
  })
})

describe('saving videos on the phone', () => {
  const video = { id: 'vid1', title: 'Video', uploader: 'Channel', duration: 600, thumbnailUrl: '' }

  it('has the server make an MP4, copies it, then deletes the server copy', async () => {
    api.start.mockResolvedValue({ id: 42 })
    api.getById
      .mockResolvedValueOnce({ status: 'DOWNLOADING', downloadedBytes: 1000 })
      .mockResolvedValue({ status: 'COMPLETED', downloadedBytes: FILE.length })
    const fetchMock = vi.fn(rangeResponse)
    vi.stubGlobal('fetch', fetchMock)
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    try {
      await saveVideo(video, '720p')
      await vi.runAllTimersAsync()
      await vi.runAllTimersAsync()
    } finally {
      vi.useRealTimers()
    }
    await settle()

    expect(api.start).toHaveBeenCalledWith(expect.objectContaining({
      videoId: 'vid1', forPhone: true,
      streamUrl: 'https://rr.googlevideo.com/v720',
      audioStreamUrl: 'https://rr.googlevideo.com/videoplayback?itag=140&dur=201.5',
    }))
    expect(fetchMock.mock.calls[0][0]).toBe('/api/downloads/42/play')
    const saved = await getItem(videoKey)
    expect(saved?.status).toBe('done')
    expect(saved?.pieces).toBe(2) // 1 MiB, then twice that
    expect(api.remove).toHaveBeenCalledWith(42)
  })

  it('keeps how much the server has to fetch, and never counts backwards', async () => {
    api.start.mockResolvedValue({ id: 42 })
    api.getById
      .mockResolvedValueOnce({ status: 'DOWNLOADING', downloadedBytes: 3000, fileSize: 10_000 })
      .mockResolvedValueOnce({ status: 'DOWNLOADING', downloadedBytes: 1000, fileSize: -1 })
      .mockResolvedValue({ status: 'COMPLETED', downloadedBytes: FILE.length })
    vi.stubGlobal('fetch', vi.fn(rangeResponse))
    const seen: string[] = []
    const stop = useOfflineStore.subscribe(state => {
      const item = state.items[videoKey]
      if (item?.status === 'preparing' && item.preparedTotal) seen.push(`${item.preparedBytes}/${item.preparedTotal}`)
    })
    await saveVideo(video, '720p')
    // Two real 2-second polls of the server
    await vi.waitFor(() => expect(testing.busy()).toBe(false), { timeout: 8000 })
    stop()
    expect(new Set(seen)).toEqual(new Set(['3000/10000']))
  }, 10_000)

  it("can't save videos without permission to download", async () => {
    useOfflineStore.setState({ canSaveVideos: false })
    vi.stubGlobal('fetch', vi.fn(rangeResponse))
    await saveVideo(video, '480p')
    await settle()
    const saved = await getItem(videoKey)
    expect(saved?.status).toBe('failed')
    expect(saved?.error).toBe('Downloads are turned off for your profile')
    expect(api.start).not.toHaveBeenCalled()
  })

  it('treats a server that is down as no connection, not as a failure', () => {
    expect(testing.isConnectionProblem(new TypeError('Load failed'))).toBe(true)
    expect(testing.isConnectionProblem({ isAxiosError: true })).toBe(true)
    expect(testing.isConnectionProblem({ isAxiosError: true, response: { status: 502 } })).toBe(true)
    expect(testing.isConnectionProblem({ isAxiosError: true, response: { status: 500 } })).toBe(false)
  })
})

describe('saving albums and playlists on the phone', () => {
  const track = (id: string): MusicTrack => ({ ...song, id, title: id })
  const small = new Uint8Array(20_000) // just over the 16 KB a real song needs
  const key = (id: string) => offlineKey(OWNER, 'song', id)
  const playlist = { id: '/music/playlist/3', label: 'Playlist', title: 'Road trip' }
  const album = { id: '/music/album?id=x', label: 'Album', title: 'Live' }

  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => rangeResponse(url, init, small)))
  })

  const store = () => useOfflineStore.getState()

  it('remembers the playlist, not just its songs', async () => {
    await saveList(playlist, [track('a'), track('b')])
    await settle()

    const [saved] = await listLists(OWNER)
    expect(saved).toMatchObject({ key: listKey(OWNER, playlist.id), title: 'Road trip', label: 'Playlist', trackIds: ['a', 'b'] })
    expect(store().lists[saved.key]?.trackIds).toEqual(['a', 'b'])
    expect((await getItem(key('a')))?.status).toBe('done')
    // Saved as part of the playlist, not on their own
    expect((await getItem(key('a')))?.alone).toBe(false)
  })

  it('saving the playlist again adds its new songs and keeps when it was first saved', async () => {
    await saveList(playlist, [track('a'), track('b')])
    await settle()
    const first = store().lists[listKey(OWNER, playlist.id)]
    await saveList(playlist, [track('c'), track('a')])
    await settle()

    const again = store().lists[listKey(OWNER, playlist.id)]
    expect(again.trackIds).toEqual(['c', 'a', 'b'])
    expect(again.addedAt).toBe(first.addedAt)
    expect(await listLists(OWNER)).toHaveLength(1)
    expect((await getItem(key('c')))?.status).toBe('done')
  })

  it('removing a playlist keeps songs saved on their own or in another saved list', async () => {
    await saveSongs([track('mine')])
    await saveList(playlist, [track('mine'), track('shared'), track('only')])
    await saveList(album, [track('shared')])
    await settle()

    await removeList(listKey(OWNER, playlist.id))

    expect(await listLists(OWNER)).toHaveLength(1)
    expect(store().lists[listKey(OWNER, playlist.id)]).toBeUndefined()
    expect(await getItem(key('only'))).toBeUndefined()
    expect(store().items[key('only')]).toBeUndefined()
    expect((await getItem(key('mine')))?.status).toBe('done')
    expect((await getItem(key('shared')))?.status).toBe('done')
  })

  it('a playlist song later saved on its own stays when the playlist is removed', async () => {
    await saveList(playlist, [track('a')])
    await settle()
    expect(await saveSongs([track('a')])).toBe(0) // not downloaded twice
    expect((await getItem(key('a')))?.alone).toBe(true)

    await removeList(listKey(OWNER, playlist.id))
    expect((await getItem(key('a')))?.status).toBe('done')
  })

  it('saving a playlist never takes away "saved on its own"', async () => {
    await saveSongs([track('a')])
    await saveList(playlist, [track('a')])
    await settle()
    expect((await getItem(key('a')))?.alone).toBe(true)
  })

  it('works out which songs go with a removed list', () => {
    const list = (id: string, trackIds: string[]): OfflineList =>
      ({ key: listKey(OWNER, id), owner: OWNER, id, label: 'Playlist', title: id, trackIds, addedAt: 0 })
    const done = (id: string, alone: boolean): OfflineItem => ({
      key: key(id), kind: 'song', id, owner: OWNER, title: id, artist: '', duration: 1, thumbnailUrl: '',
      status: 'done', bytes: 1, total: 1, pieces: 1, mimeType: '', addedAt: 0, attempts: 0, alone,
    })
    const one = list('/one', ['a', 'b', 'c', 'missing'])
    const two = list('/two', ['c'])
    const items = Object.fromEntries([done('a', false), done('b', true), done('c', false)].map(i => [i.key, i]))
    expect(songsOnlyIn(one, [one, two], items)).toEqual([key('a')])
    expect(songsOnlyIn(one, [one], items)).toEqual([key('a'), key('c')])
  })
})

describe('song quality', () => {
  it('data saver downloads the smaller sound and remembers the choice', async () => {
    const saved = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => saved.set(k, v) })
    api.getStreamById.mockResolvedValue({
      audioStreams: [
        { url: 'https://rr.googlevideo.com/videoplayback?itag=140&dur=201.5', quality: '128kbps', format: 'M4A', isVideoOnly: false, codec: 'mp4a.40.2', bitrate: 128 },
        { url: 'https://rr.googlevideo.com/videoplayback?itag=139&dur=201.5', quality: '48kbps', format: 'M4A', isVideoOnly: false, codec: 'mp4a.40.5', bitrate: 48 },
      ],
      videoStreams: [],
    })
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => rangeResponse(url, init, new Uint8Array(20_000)))
    vi.stubGlobal('fetch', fetchMock)

    setSongQuality('saver')
    expect(saved.get('chrupipe:song-quality')).toBe('saver')
    await saveSongs([song])
    await settle()

    expect((await getItem(songKey))?.songQuality).toBe('saver')
    const audioCalls = fetchMock.mock.calls.map(([url]) => decodeURIComponent(String(url))).filter(u => u.includes('itag='))
    expect(audioCalls.length).toBeGreaterThan(0)
    expect(audioCalls.every(u => u.includes('itag=139'))).toBe(true)
  })
})

describe('podcast episodes saved as songs', () => {
  const episode: MusicTrack = { id: 'ep1', title: 'Episode', artist: 'Show', duration: 3000, thumbnailUrl: '', kind: 'podcast', showId: 7 }
  const epKey = offlineKey(OWNER, 'song', 'ep1')
  const stub = () => vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) =>
    String(url).includes('hqdefault') ? new Response('', { status: 404 }) : rangeResponse(url, init)))

  it('is marked as a podcast, and as automatic when the rule saved it', async () => {
    stub()
    expect(await saveSongs([episode], { alone: false, auto: true })).toBe(1)
    await settle()
    const saved = await getItem(epKey)
    expect(saved?.status).toBe('done')
    expect(saved?.source).toBe('podcast')
    expect(saved?.auto).toBe(true)
    expect(saved?.alone).toBe(false)
  })

  it('a hand save of an automatic one makes it the person\'s, never removed by the rule', async () => {
    stub()
    await saveSongs([episode], { alone: false, auto: true })
    await settle()
    expect(await saveSongs([episode])).toBe(0)
    const kept = await getItem(epKey)
    expect(kept?.auto).toBe(false)
    expect(kept?.alone).toBe(true)
  })

  it('the rule retrying a failed hand save leaves it saved by hand', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 500 })))
    await saveSongs([episode])
    await settle()
    expect((await getItem(epKey))?.status).toBe('failed')
    stub()
    expect(await saveSongs([episode], { alone: false, auto: true })).toBe(1)
    await settle()
    const saved = await getItem(epKey)
    expect(saved?.auto).toBe(false)
    expect(saved?.alone).toBe(true)
  })

  it('a plain song has no podcast mark', async () => {
    stub()
    await saveSongs([song])
    await settle()
    const saved = await getItem(songKey)
    expect(saved?.source).toBeUndefined()
    expect(saved?.auto).toBeUndefined()
  })
})


describe('SponsorBlock segments kept with a saved item', () => {
  const ID = 'dQw4w9WgXcQ'
  const yt: MusicTrack = { ...song, id: ID }
  const key = offlineKey(OWNER, 'song', ID)
  const fileFetch = () => vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) =>
    url.includes('hqdefault') ? new Response('', { status: 404 }) : rangeResponse(url, init)))

  it('stores the segments once the item is done', async () => {
    fileFetch()
    sb.fetch.mockResolvedValue([{ startTime: 5, endTime: 30, category: 'sponsor', actionType: 'skip', UUID: 'u' }])
    await saveSongs([yt])
    await settle()
    await vi.waitFor(async () => { expect((await getItem(key))?.segments).toBeDefined() })
    const saved = await getItem(key)
    expect(saved?.status).toBe('done')
    expect(saved?.segments).toEqual([{ start: 5, end: 30, category: 'sponsor' }])
    expect(saved?.segmentsAt).toBeGreaterThan(0)
    expect(sb.fetch).toHaveBeenCalledWith(ID, ['sponsor', 'intro'])
  })

  it('a failed request leaves the item done, without segments', async () => {
    fileFetch()
    sb.fetch.mockRejectedValue(new Error('down'))
    await saveSongs([yt])
    await settle()
    await vi.waitFor(() => { expect(sb.fetch).toHaveBeenCalled() })
    const saved = await getItem(key)
    expect(saved?.status).toBe('done')
    expect(saved?.segments).toBeUndefined()
    expect(saved?.segmentsAt).toBeUndefined()
  })

  it('needsSegments: missing or older than 7 days, done items with a YouTube id only', () => {
    const now = 10 * 24 * 3600_000
    const base = { id: ID, status: 'done' } as OfflineItem
    expect(needsSegments(base, now)).toBe(true)
    expect(needsSegments({ ...base, segments: [], segmentsAt: now - 1000 }, now)).toBe(false)
    expect(needsSegments({ ...base, segments: [], segmentsAt: now - 8 * 24 * 3600_000 }, now)).toBe(true)
    expect(needsSegments({ ...base, status: 'downloading' }, now)).toBe(false)
    expect(needsSegments({ ...base, id: 'not-youtube-id-at-all' }, now)).toBe(false)
  })

  it('the start-up pass fills in at most 20 items, one after another', async () => {
    const { putItem } = await import('./db')
    for (let i = 0; i < 25; i++) {
      const id = `abcdefghi${String(i).padStart(2, '0')}`
      await putItem({ key: offlineKey(OWNER, 'song', id), kind: 'song', id, owner: OWNER, title: id, artist: '', duration: 1, thumbnailUrl: '',
        status: 'done', bytes: 1, total: 1, pieces: 1, mimeType: 'audio/mp4', addedAt: i, attempts: 0 })
    }
    let running = 0, overlap = false
    sb.fetch.mockImplementation(async () => { running++; if (running > 1) overlap = true; await Promise.resolve(); running--; return [] })
    await testing.refreshSegments()
    expect(sb.fetch).toHaveBeenCalledTimes(20)
    expect(overlap).toBe(false)
  })
})

describe('covers', () => {
  const thumbnailUrl = 'https://i.ytimg.com/vi/song1/hqdefault.jpg'
  const picture = () => new Response('picture', { headers: { 'content-type': 'image/jpeg' } })

  it('are kept apart from the item, so progress updates never touch them', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => (url.includes('hqdefault') ? picture() : rangeResponse(url, init))))
    await saveSongs([{ ...song, thumbnailUrl }])
    await settle()
    const saved = (await getItem(songKey))!
    expect(saved.status).toBe('done')
    expect(saved.hasCover).toBe(true)
    expect(Object.values(saved).some(v => v instanceof Blob)).toBe(false)
    expect(useOfflineStore.getState().items[songKey].hasCover).toBe(true)
    expect(await (await readCover(songKey))?.text()).toBe('picture')
  })

  it('that are missing are fetched again at app start, once', async () => {
    const fetchMock = vi.fn(async () => picture())
    vi.stubGlobal('fetch', fetchMock)
    const saved: OfflineItem = {
      key: songKey, kind: 'song', id: 'song1', owner: OWNER, title: 'Song', artist: 'Band', duration: 1, thumbnailUrl,
      status: 'done', bytes: 1, total: 1, pieces: 1, mimeType: 'audio/mp4', addedAt: 1, attempts: 0, hasCover: false,
    }
    await putItem(saved)
    await testing.repairCovers()
    await testing.repairCovers()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(await getItem(songKey)).toEqual({ ...saved, hasCover: true })
    expect(await (await readCover(songKey))?.text()).toBe('picture')
  })

  it('fetched at app start never undo a change made meanwhile', async () => {
    const list: OfflineList = { key: listKey(OWNER, 'PL'), owner: OWNER, id: 'PL', label: 'Playlist', title: 'PL', trackIds: ['song1'], addedAt: 1 }
    await putItem({
      key: songKey, kind: 'song', id: 'song1', owner: OWNER, title: 'Song', artist: 'Band', duration: 1, thumbnailUrl,
      status: 'done', bytes: 1, total: 1, pieces: 1, mimeType: 'audio/mp4', addedAt: 1, attempts: 0, alone: false,
    })
    await putList(list)
    await refreshOffline()
    let arrive!: (r: Response) => void
    const fetchMock = vi.fn(() => new Promise<Response>(resolve => { arrive = resolve }))
    vi.stubGlobal('fetch', fetchMock)
    const repair = testing.repairCovers()
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled())
    // Saved for itself while its cover is on the way
    await saveSongs([song], { alone: true })
    arrive(picture())
    await repair

    expect(useOfflineStore.getState().items[songKey]).toMatchObject({ alone: true, hasCover: true })
    await removeList(list.key)
    expect(await getItem(songKey)).toBeDefined()
  })
})

describe("when this device can't store a download (#146)", () => {
  const put = IDBObjectStore.prototype.put
  afterEach(() => { IDBObjectStore.prototype.put = put })

  /** Storage that refuses to write an item again once it's queued (pieces and other songs still work) */
  function refuseWrites(key: string, name = 'UnknownError') {
    let refusing = true
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, value: OfflineItem, ...rest: []) {
      if (refusing && value.key === key && value.owner !== undefined) throw new DOMException('refused', name)
      return put.call(this, value, ...rest)
    }
    return () => { refusing = false }
  }
  const shown = (key = songKey) => useOfflineStore.getState().items[key]
  async function queued(...tracks: MusicTrack[]) {
    vi.stubGlobal('navigator', { onLine: false }) // only queues them
    await saveSongs(tracks)
    await settle()
    vi.stubGlobal('navigator', { onLine: true })
  }
  async function tries(n: number) {
    for (let i = 0; i < n; i++) { await testing.run(); await settle() }
  }

  it('says so after 3 tries, then stops trying', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => rangeResponse(url, init)))
    await queued(song)
    refuseWrites(songKey)
    await tries(2)
    expect(shown().status).toBe('queued')
    await tries(1)
    expect(shown()).toMatchObject({ status: 'failed', error: expect.stringContaining("couldn't store") })

    api.getStreamById.mockClear()
    await tries(3)
    expect(api.getStreamById).not.toHaveBeenCalled()
    expect(shown().status).toBe('failed')
  })

  it('Try again finishes it once the storage works', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => rangeResponse(url, init)))
    await queued(song)
    const allow = refuseWrites(songKey)
    await tries(3)
    expect(shown().status).toBe('failed')

    allow()
    await retrySaved(songKey)
    await settle()
    expect(shown().status).toBe('done')
    expect(await isWholeFile(await readFile((await getItem(songKey))!))).toBe(true)
  })

  it('Try again fails again, with the reason, if it still does not', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => rangeResponse(url, init)))
    await queued(song)
    refuseWrites(songKey)
    await tries(3)
    await retrySaved(songKey)
    await settle()
    expect(shown().status).toBe('queued')
    await tries(2)
    expect(shown().status).toBe('failed')
  })

  it('says when the space ran out', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => rangeResponse(url, init)))
    await queued(song)
    refuseWrites(songKey, 'QuotaExceededError')
    await tries(3)
    expect(shown().error).toContain('Not enough space')
  })

  it('does not hold up the downloads after it', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => rangeResponse(url, init)))
    const other = { ...song, id: 'song2' }
    await queued(song, other)
    refuseWrites(songKey)
    await tries(3)
    expect(shown().status).toBe('failed')
    expect(shown(offlineKey(OWNER, 'song', 'song2')).status).toBe('done')
  })

  /** Every transaction fails, as when the connection to the database is gone */
  const transaction = IDBDatabase.prototype.transaction
  afterEach(() => { IDBDatabase.prototype.transaction = transaction })
  function cutDatabase() {
    IDBDatabase.prototype.transaction = () => { throw new DOMException('closing', 'InvalidStateError') }
    return () => { IDBDatabase.prototype.transaction = transaction }
  }

  it('opens the database again after its connection died', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => rangeResponse(url, init)))
    await queued(song)
    const dead = new Set<IDBDatabase>()
    IDBDatabase.prototype.transaction = function (this: IDBDatabase, ...args: Parameters<typeof transaction>) {
      if (dead.size === 0) dead.add(this)
      if (dead.has(this)) throw new DOMException('closing', 'InvalidStateError')
      return transaction.apply(this, args)
    }
    await tries(2)
    expect(dead.size).toBe(1)
    expect(shown().status).toBe('done')
  })

  it('says so when the database stays gone, and Try again works once it is back', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => rangeResponse(url, init)))
    await queued(song, { ...song, id: 'song2' })
    const restore = cutDatabase()
    await tries(2)
    expect(shown().status).toBe('queued')
    await tries(1)
    expect(shown()).toMatchObject({ status: 'failed', error: expect.stringContaining("couldn't store") })
    expect(shown(offlineKey(OWNER, 'song', 'song2')).status).toBe('failed')

    // Still gone: the tap does something, and it says so again
    await retrySaved(songKey)
    await settle()
    expect(shown().status).toBe('queued')
    await tries(2)
    expect(shown().status).toBe('failed')

    restore()
    await retrySaved(songKey)
    await settle()
    expect(shown().status).toBe('done')
    expect(await isWholeFile(await readFile((await getItem(songKey))!))).toBe(true)
  })

  it('does not add up refusals of a download that gets further in between', async () => {
    // Before each piece a request fails; the storage is briefly out just then
    const allowed: (() => void)[] = []
    let calls = 0
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (++calls % 2 === 1) { allowed.push(refuseWrites(songKey)); return new Response('', { status: 500 }) }
      return rangeResponse(url, init)
    }))
    await queued(song)
    for (let i = 0; i < 4; i++) {
      await tries(1)
      if (i < 3) expect(shown().status).toBe('downloading')
      allowed.splice(0).forEach(allow => allow())
      IDBObjectStore.prototype.put = put
    }
    expect(shown().status).toBe('done')
  })

  it('does not blame the storage when the network is gone too', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Load failed') }))
    await queued(song)
    const get = IDBObjectStore.prototype.get
    IDBObjectStore.prototype.get = () => { throw new DOMException('refused', 'UnknownError') }
    try {
      await tries(5)
    } finally { IDBObjectStore.prototype.get = get }
    expect(shown().status).toBe('downloading')
    expect(useOfflineStore.getState().waiting).toEqual({ [songKey]: true })
  })

  it('a video the server finished fails with the reason too, and is not made again', async () => {
    api.start.mockResolvedValue({ id: 5 })
    api.getById.mockResolvedValue({ status: 'COMPLETED', downloadedBytes: 10 })
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Load failed') }))
    await saveVideo({ id: 'vid1', title: 'V', uploader: 'U', duration: 10, thumbnailUrl: '' }, '720p')
    await settle()
    refuseWrites(videoKey)
    await tries(3)
    expect(shown(videoKey).status).toBe('failed')
    expect(api.start).toHaveBeenCalledTimes(1)
  })
})

describe('waiting for the connection', () => {
  it('is marked while it lasts and cleared when the download moves on', async () => {
    let down = true
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (down) throw new TypeError('Load failed')
      return rangeResponse(url, init)
    }))
    await saveSongs([song])
    await settle()
    expect(useOfflineStore.getState().waiting).toEqual({ [songKey]: true })
    down = false
    await testing.run()
    await settle()
    expect(useOfflineStore.getState().waiting).toEqual({})
    expect(useOfflineStore.getState().items[songKey]?.status).toBe('done')
  })
})

describe('slow and broken connections (#210)', () => {
  const KIB = 1024
  const video = { id: 'vid1', title: 'Video', uploader: 'Channel', duration: 600, thumbnailUrl: '' }

  /** An answer whose body the test sends bit by bit */
  function manual(init?: RequestInit, file = FILE, status = 206) {
    const range = new Headers(init?.headers).get('Range') ?? ''
    const [, from, to] = /bytes=(\d+)-(\d+)/.exec(range) ?? []
    let at = status === 200 ? 0 : Number(from)
    const end = status === 200 ? file.length - 1 : Math.min(Number(to), file.length - 1)
    let body!: ReadableStreamDefaultController<Uint8Array>
    const response = new Response(new ReadableStream<Uint8Array>({ start(c) { body = c } }), {
      status,
      headers: status === 200
        ? { 'content-length': String(file.length), 'content-type': 'audio/mp4' }
        : { 'content-range': `bytes ${at}-${end}/${file.length}`, 'content-type': 'audio/mp4' },
    })
    return {
      response,
      signal: init!.signal!,
      send(n: number) { body.enqueue(file.slice(at, at + n)); at += n },
      /** Errors only after what was sent has been read, as a dropped connection does */
      async drop() { await pause(); body.error(new TypeError('network connection was lost')) },
    }
  }
  const pause = () => new Promise(r => setTimeout(r, 0))
  const rangeOf = (init?: RequestInit) => new Headers(init?.headers).get('Range')

  /** The first requests are answered by hand, the rest at once */
  function serve(byHand: number, status = 206) {
    const answers: ReturnType<typeof manual>[] = []
    const ranges: (string | null)[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      ranges.push(rangeOf(init))
      if (ranges.length > byHand) return rangeResponse(url, init)
      const answer = manual(init, FILE, status)
      answers.push(answer)
      return answer.response
    }))
    const next = async (n = 1) => {
      await vi.waitFor(() => expect(answers.length).toBeGreaterThanOrEqual(n), { interval: 1 })
      return answers[n - 1]
    }
    return { ranges, next }
  }
  const clock = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  const shown = () => useOfflineStore.getState().items[songKey]
  afterEach(() => { vi.useRealTimers() })

  it('keeps what arrived of a piece that breaks off, and asks for the rest from there', async () => {
    const { ranges, next } = serve(1)
    await saveSongs([song])
    const first = await next()
    first.send(300 * KIB)
    await first.drop()
    await settle()
    const saved = await getItem(songKey)
    expect(ranges[1]).toBe(`bytes=${300 * KIB}-${(300 + 512) * KIB - 1}`)
    expect(saved?.status).toBe('done')
    expect(await isWholeFile(await readFile(saved!))).toBe(true)
  })

  it('keeps nothing of a few bytes, and waits without counting a failed try', async () => {
    const { ranges, next } = serve(1)
    await saveSongs([song])
    const first = await next()
    first.send(10 * KIB)
    await first.drop()
    await settle()
    expect(await getItem(songKey)).toMatchObject({ status: 'downloading', bytes: 0, pieces: 0, attempts: 0 })
    expect(shown().bytes).toBe(0)
    expect(useOfflineStore.getState().waiting[songKey]).toBe(true)
    expect(ranges).toHaveLength(1)
  })

  it('stops a request that is never answered, and asks again', async () => {
    clock()
    let calls = 0
    let first: AbortSignal | undefined
    vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
      if (++calls > 1) return Promise.resolve(rangeResponse(url, init))
      first = init!.signal!
      return new Promise<Response>(() => {})
    }))
    await saveSongs([song])
    await vi.waitFor(() => expect(calls).toBe(1))
    await vi.advanceTimersByTimeAsync(31_000)
    await settle()
    expect(first?.aborted).toBe(true)
    expect(await getItem(songKey)).toMatchObject({ attempts: 0 })
    expect(useOfflineStore.getState().waiting[songKey]).toBe(true)

    await testing.run()
    await settle()
    expect((await getItem(songKey))?.status).toBe('done')
  })

  it('stops a body that goes silent, keeping what it sent', async () => {
    clock()
    const { ranges, next } = serve(1)
    await saveSongs([song])
    const first = await next()
    first.send(100 * KIB)
    await vi.advanceTimersByTimeAsync(21_000)
    await settle()
    expect(first.signal.aborted).toBe(true)
    expect(ranges[1]?.startsWith(`bytes=${100 * KIB}-`)).toBe(true)
    expect((await getItem(songKey))?.status).toBe('done')
  })

  it('leaves a slow but steady piece alone, and shows its bytes without storing them', async () => {
    clock()
    const { ranges, next } = serve(1)
    await saveSongs([song])
    const first = await next()
    for (let i = 1; i <= 4; i++) {
      first.send(100 * KIB)
      await vi.waitFor(() => expect(shown().bytes).toBe(i * 100 * KIB), { interval: 1 })
      await vi.advanceTimersByTimeAsync(15_000)
    }
    expect(first.signal.aborted).toBe(false)
    expect(ranges).toHaveLength(1)
    expect(shown().total).toBe(FILE.length)
    expect((await getItem(songKey))?.bytes).toBe(0)
  })

  it('back on screen, replaces a silent request at once and leaves a receiving one alone', async () => {
    clock()
    let back = () => {}
    vi.stubGlobal('window', { addEventListener: () => {} })
    vi.stubGlobal('document', { hidden: false, addEventListener: (_: string, listener: () => void) => { back = listener } })
    setOfflineProfile({ id: OWNER, canDownload: true })
    const { ranges, next } = serve(1)
    await saveSongs([song])
    const first = await next()
    first.send(100 * KIB)
    await vi.waitFor(() => expect(shown().bytes).toBe(100 * KIB), { interval: 1 })

    back()
    expect(first.signal.aborted).toBe(false)
    // The clock moves on while the timers stand still, as with a paused app
    vi.setSystemTime(Date.now() + 60_000)
    back()
    expect(first.signal.aborted).toBe(true)
    await settle()
    expect(ranges[1]?.startsWith(`bytes=${100 * KIB}-`)).toBe(true)
    expect((await getItem(songKey))?.status).toBe('done')
  })

  it('removing during a piece stops the request, and nothing comes back', async () => {
    const { ranges, next } = serve(1)
    await saveSongs([song])
    const first = await next()
    first.send(200 * KIB)
    await vi.waitFor(() => expect(shown().bytes).toBe(200 * KIB))
    await removeSaved(songKey)
    await settle()
    expect(first.signal.aborted).toBe(true)
    expect(await getItem(songKey)).toBeUndefined()
    expect(shown()).toBeUndefined()
    expect(ranges).toHaveLength(1)
  })

  it("doesn't keep part of a whole-file answer", async () => {
    const { next } = serve(1, 200)
    await saveSongs([song])
    const first = await next()
    first.send(300 * KIB)
    await first.drop()
    await settle()
    expect(await getItem(songKey)).toMatchObject({ bytes: 0, pieces: 0, attempts: 0 })
  })

  it("starts over when a publisher's file changes size after a kept part", async () => {
    const other = new Uint8Array(2_600_000).fill(7)
    const item = { ...song, id: 'rss_ads', kind: 'podcast' as const, youtubeId: null }
    let first: ReturnType<typeof manual> | undefined
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (first) return rangeResponse(url, init, other)
      first = manual(init)
      return first.response
    }))
    await saveSongs([item])
    await vi.waitFor(() => expect(first).toBeDefined())
    first!.send(300 * KIB)
    await first!.drop()
    await settle()
    const saved = await getItem(offlineKey(OWNER, 'song', 'rss_ads'))
    expect(saved?.bytes).toBe(other.length)
    expect(new Uint8Array(await (await readFile(saved!)).arrayBuffer()).every(b => b === 7)).toBe(true)
  })

  /** Sizes asked for (KiB) when request n takes seconds[n] to be answered */
  async function sizes(start: () => Promise<unknown>, seconds: number[], length: number) {
    vi.useFakeTimers({ toFake: ['Date'] })
    const file = new Uint8Array(length)
    const asked: number[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      const [, from, to] = /bytes=(\d+)-(\d+)/.exec(rangeOf(init)!)!
      vi.setSystemTime(Date.now() + (seconds[asked.length] ?? 0) * 1000)
      asked.push((Number(to) - Number(from) + 1) / KIB)
      return rangeResponse(url, init, file)
    }))
    await start()
    await settle()
    return asked
  }

  it("a video's pieces follow the speed, between 256 KiB and 4 MiB", async () => {
    api.start.mockResolvedValue({ id: 42 })
    api.getById.mockResolvedValue({ status: 'COMPLETED', downloadedBytes: 1 })
    const asked = await sizes(() => saveVideo(video, '720p'), [0, 0, 0, 0, 16, 16, 16, 16, 16, 5, 0], 20 * KIB * KIB)
    expect(asked.slice(0, 12)).toEqual([1024, 2048, 4096, 4096, 4096, 2048, 1024, 512, 256, 256, 256, 512])
  })

  it("a song's pieces only shrink from 1 MiB, and recover to it", async () => {
    const asked = await sizes(() => saveSongs([song]), [0, 0, 16, 16, 16], 6 * KIB * KIB)
    expect(asked.slice(0, 8)).toEqual([1024, 1024, 1024, 512, 256, 256, 512, 1024])
  })
})
