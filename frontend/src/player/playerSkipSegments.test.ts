/**
 * SponsorBlock skipping in the audio engine: saved segments offline, user
 * categories for streamed episodes, songs unchanged. Fake <audio> element.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../api/client', () => ({
  extractorApi: { getStreamById: vi.fn(async () => ({ duration: 3600, audioStreams: [{ url: 'https://x/a.m4a', mimeType: 'audio/mp4', bitrate: 1 }] })) },
  musicApi: { radio: vi.fn(async () => []) },
}))
vi.mock('../api/sponsorblock', () => ({ fetchSponsorSegments: vi.fn(async () => []) }))
vi.mock('../offline/files', () => ({ savedSegments: vi.fn(async () => undefined), savedSongFile: vi.fn(async () => ({ url: 'blob:saved', duration: 3600 })) }))
vi.mock('../utils/playback', () => ({ pickAudioStream: () => ({ url: 'u' }), proxyMediaUrl: (u: string) => u }))

class FakeAudio extends EventTarget {
  static last: FakeAudio
  src = ''
  currentTime = 0
  duration = NaN
  paused = true
  seeking = false
  readyState = 0
  volume = 1
  preload = ''
  playbackRate = 1
  defaultPlaybackRate = 1
  error = null
  networkState = 0
  buffered: { length: number; end: (i: number) => number } = { length: 0, end: () => 0 }
  constructor() { super(); FakeAudio.last = this }
  setAttribute() {}
  removeAttribute() { this.src = '' }
  load() {}
  async play() { this.paused = false; this.fire('play') }
  pause() { if (!this.paused) { this.paused = true; this.fire('pause') } }
  fire(name: string) { this.dispatchEvent(new Event(name)) }
  /** The browser finished loading the source */
  loaded(duration: number) {
    this.duration = duration
    this.readyState = 4
    this.fire('loadedmetadata')
  }
}

const ep = (id: string, kind: 'podcast' | 'music' = 'podcast') =>
  ({ id, title: id, artist: 'Show', duration: 3600, thumbnailUrl: '', kind })

const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve() }

/** The test environment is plain Node (no DOM): a tiny localStorage and document */
const memory = new Map<string, string>()
const fakeStorage = {
  getItem: (k: string) => memory.get(k) ?? null,
  setItem: vi.fn((k: string, v: string) => { memory.set(k, String(v)) }),
  removeItem: (k: string) => { memory.delete(k) },
  clear: () => memory.clear(),
}

let p: typeof import('./player')
let store: typeof import('./useMusicStore')['useMusicStore']
let progress: typeof import('../features/podcast/episodeProgress')['episodeProgress']

beforeEach(async () => {
  vi.resetModules()
  vi.useFakeTimers()
  vi.stubGlobal('Audio', FakeAudio)
  memory.clear()
  fakeStorage.setItem.mockClear()
  vi.stubGlobal('localStorage', fakeStorage)
  vi.stubGlobal('document', { hidden: false, querySelectorAll: () => [], addEventListener() {} })
  vi.stubGlobal('location', { href: 'http://localhost/' })
  p = await import('./player')
  store = (await import('./useMusicStore')).useMusicStore
  progress = (await import('../features/podcast/episodeProgress')).episodeProgress
  ;(await import('./playbackProgress')).setPlaybackProgress(progress)
  progress.bind(1) // the cache belongs to the signed-in profile (M5.1c); its key carries the profile id
  store.setState({ queue: [], index: -1, rate: 1, sleep: null, resumeAt: 0 })
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

let useAppStore: typeof import('../store/useAppStore')['useAppStore']

async function mocks() {
  return {
    fetchSeg: (await import('../api/sponsorblock')).fetchSponsorSegments as unknown as ReturnType<typeof vi.fn>,
    savedSeg: (await import('../offline/files')).savedSegments as unknown as ReturnType<typeof vi.fn>,
  }
}

async function startPlaying(tracks: ReturnType<typeof ep>[]) {
  p.playTracks(tracks, 0)
  await flush()
  const a = FakeAudio.last
  a.loaded(3600)
  await flush()
  return a
}

const tick = (a: FakeAudio, t: number) => { a.currentTime = t; a.fire('timeupdate') }

beforeEach(async () => {
  useAppStore = (await import('../store/useAppStore')).useAppStore
  const m = await mocks()
  m.savedSeg.mockReset(); m.savedSeg.mockResolvedValue(undefined)
  m.fetchSeg.mockReset(); m.fetchSeg.mockResolvedValue([])
  useAppStore.setState({ sponsorBlockEnabled: true, sponsorBlockCategories: ['sponsor'], musicSkipNonMusic: false })
})

describe('SponsorBlock skipping', () => {
  it('a saved episode skips its kept segments with no request (offline)', async () => {
    const { fetchSeg, savedSeg } = await mocks()
    fetchSeg.mockClear()
    savedSeg.mockResolvedValueOnce([
      { start: 100, end: 160, category: 'sponsor' },
      { start: 300, end: 330, category: 'intro' }, // not one of the user's categories
    ])
    const a = await startPlaying([ep('a')])
    tick(a, 120)
    expect(a.currentTime).toBe(160)
    tick(a, 310)
    expect(a.currentTime).toBe(310)
    expect(fetchSeg).not.toHaveBeenCalled()
  })

  it('a streamed episode fetches the user categories', async () => {
    const { fetchSeg, savedSeg } = await mocks()
    savedSeg.mockResolvedValueOnce(undefined)
    fetchSeg.mockClear()
    fetchSeg.mockResolvedValueOnce([{ startTime: 10, endTime: 50, category: 'sponsor', actionType: 'skip', UUID: 'x' }])
    const a = await startPlaying([ep('b')])
    expect(fetchSeg).toHaveBeenCalledWith('b', ['sponsor'])
    tick(a, 20)
    expect(a.currentTime).toBe(50)
  })

  it('episodes skip nothing when SponsorBlock is off', async () => {
    const { fetchSeg, savedSeg } = await mocks()
    fetchSeg.mockClear()
    savedSeg.mockResolvedValueOnce([{ start: 100, end: 160, category: 'sponsor' }])
    useAppStore.setState({ sponsorBlockEnabled: false })
    const a = await startPlaying([ep('c')])
    tick(a, 120)
    expect(a.currentTime).toBe(120)
    expect(fetchSeg).not.toHaveBeenCalled()
  })

  it('songs are unchanged: nothing without the music setting', async () => {
    const { fetchSeg, savedSeg } = await mocks()
    savedSeg.mockResolvedValue(undefined)
    fetchSeg.mockClear()
    const a = await startPlaying([ep('s1', 'music')])
    expect(fetchSeg).not.toHaveBeenCalled()
    tick(a, 20)
    expect(a.currentTime).toBe(20)
  })

  it('songs are unchanged: music_offtopic only, with the music setting', async () => {
    const { fetchSeg, savedSeg } = await mocks()
    savedSeg.mockResolvedValue(undefined)
    fetchSeg.mockClear()
    useAppStore.setState({ musicSkipNonMusic: true })
    fetchSeg.mockResolvedValueOnce([{ startTime: 10, endTime: 50, category: 'music_offtopic', actionType: 'skip', UUID: 'y' }])
    const a = await startPlaying([ep('s2', 'music')])
    for (let i = 0; i < 5; i++) await flush()
    expect(fetchSeg).toHaveBeenCalledWith('s2', ['music_offtopic'])
    tick(a, 20)
    expect(a.currentTime).toBe(50)
  })
})

describe('hearing a skipped part after all (#153 step 6)', () => {
  const found = [{ startTime: 100, endTime: 160, category: 'sponsor', actionType: 'skip', UUID: 'x' }]
  const snackbar = async () => (await import('../components/ui/snackbarStore'))
  const playWithAd = async (tracks = [ep('a'), ep('b')]) => {
    const { fetchSeg } = await mocks()
    fetchSeg.mockResolvedValue(found)
    const a = await startPlaying(tracks)
    await flush()
    return a
  }
  const message = async () => (await snackbar()).useSnackbar.getState().message

  it('says what was skipped; Undo goes back and plays through', async () => {
    const a = await playWithAd()
    tick(a, 100)
    expect(a.currentTime).toBe(160)
    expect(store.getState().position).toBe(160)
    expect((await message())?.text).toBe('Skipped an ad (1 min)')
    ;(await message())!.action!.run()
    expect(a.currentTime).toBe(100)
    tick(a, 110)
    expect(a.currentTime).toBe(110)
    expect(store.getState().skips[0].allowed).toBe(true)
  })

  it('stays allowed when the same episode loads again, and is forgotten for the next one', async () => {
    const a = await playWithAd()
    tick(a, 100)
    ;(await message())!.action!.run()
    p.jumpTo(0) // the same track, loaded afresh
    await flush()
    a.loaded(3600)
    await flush()
    expect(store.getState().skips[0].allowed).toBe(true)
    p.jumpTo(1)
    await flush()
    a.loaded(3600)
    await flush()
    expect(store.getState().skips[0].allowed).toBe(false)
  })

  it('Undo after the track changed does nothing', async () => {
    const a = await playWithAd()
    tick(a, 100)
    const undo = (await message())!.action!
    void p.next(false)
    await flush()
    a.loaded(3600)
    await flush()
    a.currentTime = 5
    undo.run()
    expect(a.currentTime).toBe(5)
    expect(store.getState().skips[0].allowed).toBe(false)
  })

  it('stays silent for a tiny jump or a hidden page', async () => {
    const a = await playWithAd()
    tick(a, 158)
    expect(a.currentTime).toBe(160)
    expect(await message()).toBeNull()
    vi.stubGlobal('document', { hidden: true, querySelectorAll: () => [], addEventListener() {} })
    tick(a, 100)
    expect(a.currentTime).toBe(160)
    expect(await message()).toBeNull()
  })

  it("leaves another feature's Undo showing, and replaces an older skip's", async () => {
    const a = await playWithAd()
    const { showMessage, hideMessage } = await snackbar()
    showMessage('Video hidden', { undo: () => {} })
    tick(a, 100)
    expect((await message())?.text).toBe('Video hidden')
    hideMessage()
    tick(a, 100)
    tick(a, 130)
    expect((await message())?.text).toBe('Skipped an ad (30 s)')
  })

  it('Back 15 just after the ad lands before it', async () => {
    const a = await playWithAd()
    a.currentTime = 165
    p.rewind()
    expect(a.currentTime).toBe(90)
  })
})
