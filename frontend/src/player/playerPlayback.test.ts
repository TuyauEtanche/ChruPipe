/**
 * The audio engine with M2's additions (speed, skip, sleep timer, episode
 * progress, kind), driven through a fake <audio> element. Real browser
 * playback, lock-screen buttons and iOS behaviour are NOT covered here.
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
  /** A new address stops the element, without an event */
  get src() { return this.address }
  set src(url: string) { this.address = url; this.paused = true }
  private address = ''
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
  /** As in a browser: asking for what it already does sends no event */
  async play() { if (this.paused) { this.paused = false; this.fire('play') } }
  pause() { if (!this.paused) { this.paused = true; this.fire('pause') } }
  fire(name: string) { this.dispatchEvent(new Event(name)) }
  /** It plays for real: the time moves */
  moves(seconds = 0.2) {
    this.fire('playing')
    this.currentTime += seconds
    this.fire('timeupdate')
  }
  /** The browser finished loading the source */
  loaded(duration: number) {
    this.duration = duration
    this.readyState = 4
    this.fire('loadedmetadata')
  }
}

const ep = (id: string, kind: 'podcast' | 'music' = 'podcast'): import('../types').MusicTrack =>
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

const PROGRESS_KEY_USER_1 = 'chrupipe-episode-progress:user-1'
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

/** Starts the queue and finishes loading the first item */
async function startPlaying(tracks: ReturnType<typeof ep>[], start = 0) {
  p.playTracks(tracks, start)
  await flush()
  const a = FakeAudio.last
  a.loaded(3600)
  await flush()
  return a
}

// Safari keeps one play or pause state for the whole page: a tap that only asks for another song leaves the
// element alone, and utils/leader.ts sees to the lock screen once it plays (#279)
describe('a tap that starts a song', () => {
  /** What the element is asked during [tap] itself, before anything asynchronous */
  function askedDuring(a: FakeAudio, tap: () => unknown) {
    const play = vi.spyOn(a, 'play'), pause = vi.spyOn(a, 'pause')
    const events = vi.fn()
    a.addEventListener('play', events)
    a.addEventListener('pause', events)
    void tap()
    const asked = { play: play.mock.calls.length, pause: pause.mock.calls.length, events: events.mock.calls.length }
    play.mockRestore(); pause.mockRestore()
    return asked
  }

  it.each<[string, () => unknown]>([
    ['another list', () => p.playTracks([ep('c')])],
    ['next', () => p.next()],
    ['a song in the queue', () => p.jumpTo(1)],
    ['the playing one removed', () => p.removeFromQueue(0)],
  ])('%s, while one plays: nothing is asked of it yet', async (_, tap) => {
    const a = await startPlaying([ep('a'), ep('b')])
    expect(askedDuring(a, tap)).toEqual({ play: 0, pause: 0, events: 0 })
    await flush()
  })

  it('while paused: no pause(), and it plays once loaded', async () => {
    const a = await startPlaying([ep('a'), ep('b')])
    await p.toggle()
    expect(askedDuring(a, () => p.jumpTo(1))).toEqual({ play: 0, pause: 0, events: 0 })
    await flush()
    a.loaded(3600)
    await flush()
    expect(store.getState()).toMatchObject({ index: 1, playing: true })
  })

  it('a paused song resumed plays at once, without a pause() first', async () => {
    const a = await startPlaying([ep('a')])
    await p.toggle()
    expect(askedDuring(a, () => p.toggle())).toEqual({ play: 1, pause: 0, events: 1 })
    await flush()
    expect(a.paused).toBe(false)
  })
})

// Safari keeps one play or pause state for the whole page, and pause() on any element sets it (#279)
describe("a song that starts leaves a locked video's silent sound alone", () => {
  it.each([[true, 0], [false, 1]])('sound paused %s: pause() called %i times, and it stays stopped', async (paused, calls) => {
    const { wasPausedOnPurpose } = await import('../utils/pauseOnPurpose')
    const sound = Object.assign(new FakeAudio(), { paused, hasAttribute: (name: string) => name === 'data-video-sound' })
    vi.stubGlobal('document', { hidden: false, querySelectorAll: () => [sound], addEventListener() {} })
    const pause = vi.spyOn(sound, 'pause')
    ;(await import('../utils/leader')).register(sound as unknown as HTMLMediaElement)
    await startPlaying([ep('a', 'music')])
    expect(store.getState().playing).toBe(true)
    expect(pause).toHaveBeenCalledTimes(calls)
    expect(wasPausedOnPurpose(sound as unknown as HTMLMediaElement)).toBe(true)
  })
})

describe('speed', () => {
  it('applies the chosen speed to podcasts and re-applies it after a new source', async () => {
    const a = await startPlaying([ep('a'), ep('b')])
    p.setRate(1.5)
    expect(a.playbackRate).toBe(1.5)
    expect(a.defaultPlaybackRate).toBe(1.5)
    expect(store.getState().rate).toBe(1.5)
    a.playbackRate = 1 // what a new source does in a browser
    void p.next(false)
    await flush()
    expect(a.playbackRate).toBe(1.5)
  })

  it('keeps music at 1x even when a podcast speed is chosen', async () => {
    store.setState({ rate: 2 })
    const a = await startPlaying([ep('song', 'music')])
    expect(a.playbackRate).toBe(1)
    p.setRate(2.5)
    expect(a.playbackRate).toBe(1)
    expect(store.getState().rate).toBe(2.5) // remembered for the next podcast
  })

  it('clamps and cycles', async () => {
    await startPlaying([ep('a')])
    p.setRate(99)
    expect(store.getState().rate).toBe(3)
    p.cycleRate()
    expect(store.getState().rate).toBe(0.5)
  })
})

describe('skip', () => {
  it('goes back 15 s and forward 30 s', async () => {
    const a = await startPlaying([ep('a')])
    a.currentTime = 100
    p.forward()
    expect(a.currentTime).toBe(130)
    p.rewind()
    expect(a.currentTime).toBe(115)
  })
  it('does nothing with nothing loaded, and stays in bounds', async () => {
    p.forward() // must not throw
    const a = await startPlaying([ep('a')])
    a.currentTime = 3590
    p.forward()
    expect(a.currentTime).toBeLessThan(3600)
    a.currentTime = 4
    p.rewind()
    expect(a.currentTime).toBe(0)
  })
})

describe('episode progress', () => {
  it('saves against the right episode and resumes it later', async () => {
    const a = await startPlaying([ep('a'), ep('b')])
    a.currentTime = 600
    a.fire('timeupdate')
    expect(progress.get('a')?.position).toBe(600)
    void p.next(false) // leaving a
    await flush()
    expect(progress.get('a')?.position).toBe(600)
    expect(progress.get('b')).toBeUndefined()
    // back to a: starts where it was left
    p.jumpTo(0)
    await flush()
    a.loaded(3600)
    expect(a.currentTime).toBe(600)
  })

  it("a leftover time from the old episode is never saved to the new one", async () => {
    const a = await startPlaying([ep('a'), ep('b')])
    a.currentTime = 900
    a.fire('timeupdate')
    void p.next(false)
    // b is loading; the element still reports a's time and fires timeupdate
    a.fire('timeupdate')
    vi.advanceTimersByTime(2000)
    a.fire('timeupdate')
    expect(progress.get('b')).toBeUndefined()
    await flush() // b finishes loading
    expect(progress.get('b')).toBeUndefined()
  })

  it('does not overwrite saved progress with 0 while a resumed episode loads', async () => {
    progress.record('a', 700, 3600)
    p.playTracks([ep('a')])
    await flush()
    const a = FakeAudio.last
    a.readyState = 0; a.currentTime = 0
    a.fire('timeupdate')
    vi.advanceTimersByTime(2000)
    a.fire('timeupdate')
    expect(progress.get('a')?.position).toBe(700)
    a.loaded(3600)
    expect(a.currentTime).toBe(700)
  })

  it('writes storage on pause, not on every tick', async () => {
    const spy = fakeStorage.setItem
    const a = await startPlaying([ep('a')])
    spy.mockClear()
    for (let i = 1; i <= 20; i++) { vi.advanceTimersByTime(1100); a.currentTime = 100 + i; a.fire('timeupdate') }
    const progressWrites = () => spy.mock.calls.filter(c => c[0] === PROGRESS_KEY_USER_1).length
    expect(progressWrites()).toBeLessThanOrEqual(2) // 22 s of ticks: one 15 s flush at most
    a.pause()
    expect(progressWrites()).toBeGreaterThanOrEqual(1)
    expect(JSON.parse(fakeStorage.getItem(PROGRESS_KEY_USER_1)!).entries.a.position).toBe(120)
  })

  it('a finished episode starts from the beginning next time', async () => {
    const a = await startPlaying([ep('a')])
    a.currentTime = 3599
    a.fire('timeupdate')
    a.fire('ended')
    await flush()
    expect(progress.resumePosition('a')).toBe(0)
  })

  it('never records music', async () => {
    const a = await startPlaying([ep('song', 'music')])
    a.currentTime = 100
    vi.advanceTimersByTime(2000)
    a.fire('timeupdate')
    a.pause()
    expect(progress.all()).toEqual({})
  })
})

describe('sleep timer in the engine', () => {
  it('pauses when the time is up', async () => {
    const a = await startPlaying([ep('a')])
    p.startSleepTimer(10)
    expect(store.getState().sleep?.mode).toBe('time')
    vi.advanceTimersByTime(9 * 60_000)
    expect(a.paused).toBe(false)
    vi.advanceTimersByTime(60_000)
    expect(a.paused).toBe(true)
    expect(store.getState().sleep).toBeNull()
    expect(store.getState().playing).toBe(false)
  })

  it('survives track changes', async () => {
    const a = await startPlaying([ep('a'), ep('b')])
    p.startSleepTimer(10)
    void p.next(false)
    await flush()
    a.loaded(3600)
    expect(store.getState().sleep?.mode).toBe('time')
    vi.advanceTimersByTime(10 * 60_000)
    expect(a.paused).toBe(true)
  })

  it('can be turned off', async () => {
    const a = await startPlaying([ep('a')])
    p.startSleepTimer(10)
    p.cancelSleepTimer()
    vi.advanceTimersByTime(60 * 60_000)
    expect(a.paused).toBe(false)
    expect(store.getState().sleep).toBeNull()
  })

  it('is cancelled when the queue is cleared', async () => {
    const a = await startPlaying([ep('a')])
    p.startSleepTimer(10)
    p.clearQueue()
    expect(store.getState().sleep).toBeNull()
    vi.advanceTimersByTime(60 * 60_000)
    expect(a.paused).toBe(true) // was paused by clearQueue; no second pause event
  })

  it('end of episode: stops after it, with the next one ready but paused', async () => {
    const a = await startPlaying([ep('a'), ep('b')])
    p.sleepAtEndOfTrack()
    expect(store.getState().sleep).toEqual({ mode: 'track', trackId: 'a' })
    a.paused = true // a finished playback: paused is true when 'ended' fires
    a.currentTime = 3600
    a.fire('ended')
    await flush()
    expect(store.getState().index).toBe(1)
    expect(store.getState().playing).toBe(false)
    expect(a.paused).toBe(true)
    expect(store.getState().sleep).toBeNull()
  })

  it('end of episode on the last one: stops, no similar-songs radio', async () => {
    const a = await startPlaying([ep('a')])
    p.sleepAtEndOfTrack()
    a.currentTime = 3600
    a.fire('ended')
    await flush()
    expect(store.getState().playing).toBe(false)
    expect(store.getState().sleep).toBeNull()
  })

  it('end of episode follows a manual skip to another episode', async () => {
    const a = await startPlaying([ep('a'), ep('b'), ep('c')])
    p.sleepAtEndOfTrack()
    p.jumpTo(1)
    await flush()
    a.loaded(3600)
    expect(store.getState().sleep).toEqual({ mode: 'track', trackId: 'b' })
    a.currentTime = 3600
    a.fire('ended')
    await flush()
    expect(store.getState().index).toBe(2)
    expect(store.getState().playing).toBe(false)
  })

  it('does not stop playback when no timer is set', async () => {
    const a = await startPlaying([ep('a'), ep('b')])
    a.currentTime = 3600
    a.fire('ended')
    await flush()
    expect(store.getState().index).toBe(1)
    expect(store.getState().playing).toBe(true)
  })

  it('an overdue timer fires from the next playback tick', async () => {
    const a = await startPlaying([ep('a')])
    p.startSleepTimer(1)
    // the page was frozen: advance the clock without running timeouts
    const now = Date.now()
    vi.setSystemTime(now + 5 * 60_000)
    a.fire('timeupdate')
    expect(a.paused).toBe(true)
    expect(store.getState().sleep).toBeNull()
  })
})

describe('episodes in the Music player (M5.2a)', () => {
  it('the last episode ending stops; no similar-songs radio, even with autoplay on', async () => {
    const client = await import('../api/client')
    const radio = vi.mocked(client.musicApi.radio)
    radio.mockClear()
    const a = await startPlaying([ep('a')])
    a.currentTime = 3600
    a.fire('ended')
    await flush()
    expect(radio).not.toHaveBeenCalled()
    expect(store.getState().playing).toBe(false)
    expect(store.getState().queue).toHaveLength(1)
  })

  it('episodes are not added to recent songs; songs still are', async () => {
    store.setState({ recent: [] })
    await startPlaying([ep('a')])
    expect(store.getState().recent).toEqual([])
    await startPlaying([ep('song', 'music')])
    expect(store.getState().recent.map(t => t.id)).toEqual(['song'])
  })
})

describe('existing music behaviour is unchanged', () => {
  it('plays and advances through songs with no kind set', async () => {
    const song = (id: string) => ({ id, title: id, artist: 'A', duration: 200, thumbnailUrl: '' })
    p.playTracks([song('x'), song('y')])
    await flush()
    const a = FakeAudio.last
    a.loaded(200)
    await flush()
    expect(a.playbackRate).toBe(1)
    a.fire('ended')
    await flush()
    expect(store.getState().index).toBe(1)
    expect(store.getState().playing).toBe(true)
    expect(progress.all()).toEqual({})
    expect(store.getState().sleep).toBeNull()
  })
})

describe('tapping a song cancels the stale prefetch (P1)', () => {
  const savedSongFile = async () => (await import('../offline/files')).savedSongFile as unknown as ReturnType<typeof vi.fn>
  const settle = async () => { for (let i = 0; i < 60; i++) await Promise.resolve() }
  afterEach(async () => {
    ;(await savedSongFile()).mockImplementation(async () => ({ url: 'blob:saved', duration: 3600 }))
  })

  it('aborts the next-song download when another song is tapped, and never the tapped one', async () => {
    const saved = await savedSongFile()
    // only "a" is already on the phone; b and c have to be fetched
    saved.mockImplementation(async (id: string) => (id === 'a' ? { url: 'blob:saved', duration: 3600 } : null))
    const get = vi.fn((_url: string, init: RequestInit) => new Promise((_, reject) => {
      init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
    }))
    vi.stubGlobal('fetch', get)
    const songs = [ep('a', 'music'), ep('b', 'music'), ep('c', 'music')]
    p.playTracks(songs, 0)
    await settle()
    FakeAudio.last.fire('playing') // the next song is only fetched once this one is audible
    await settle()
    expect(get).toHaveBeenCalledTimes(1) // the prefetch of b, hanging
    const prefetchSignal = (get.mock.calls[0] as unknown as [string, RequestInit])[1].signal!
    expect(prefetchSignal.aborted).toBe(false)

    p.playTracks(songs, 2) // tap c while b is still downloading
    await settle()
    expect(prefetchSignal.aborted).toBe(true)
    const tappedSignal = (get.mock.calls[1] as unknown as [string, RequestInit])[1].signal!
    expect(tappedSignal.aborted).toBe(false)
  })

  it('tapping the song that is already being prefetched keeps that download', async () => {
    const saved = await savedSongFile()
    saved.mockImplementation(async (id: string) => (id === 'a' ? { url: 'blob:saved', duration: 3600 } : null))
    const get = vi.fn((_url: string, init: RequestInit) => new Promise((_, reject) => {
      init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
    }))
    vi.stubGlobal('fetch', get)
    const songs = [ep('a', 'music'), ep('b', 'music')]
    p.playTracks(songs, 0)
    await settle()
    FakeAudio.last.fire('playing') // the next song is only fetched once this one is audible
    await settle()
    const signal = (get.mock.calls[0] as unknown as [string, RequestInit])[1].signal!
    p.playTracks(songs, 1)
    await settle()
    expect(signal.aborted).toBe(false)
    expect(get).toHaveBeenCalledTimes(1)
  })
})

describe('stream first for a tapped song (P1)', () => {
  const savedSongFile = async () => (await import('../offline/files')).savedSongFile as unknown as ReturnType<typeof vi.fn>
  const settle = async () => { for (let i = 0; i < 80; i++) await Promise.resolve() }
  let listeners: Record<string, (() => void)[]>
  let doc: { hidden: boolean }
  /** The download of the song: held back until finish() */
  let finish: () => void

  beforeEach(async () => {
    ;(await savedSongFile()).mockImplementation(async () => null)
    let release!: () => void
    const gate = new Promise<void>(r => { release = r })
    finish = release
    vi.stubGlobal('fetch', vi.fn(async () => {
      await gate
      return { ok: true, status: 200, headers: new Headers({ 'content-type': 'audio/mp4' }), arrayBuffer: async () => new ArrayBuffer(40_000) }
    }))
    listeners = {}
    doc = { hidden: false, querySelectorAll: () => [], addEventListener: (n: string, f: () => void) => { (listeners[n] ??= []).push(f) } } as never
    vi.stubGlobal('document', doc)
    vi.stubGlobal('window', { addEventListener() {} })
    vi.stubGlobal('navigator', { userAgent: 'test' })
    p.initMusicPlayer()
  })
  afterEach(async () => {
    ;(await savedSongFile()).mockImplementation(async () => ({ url: 'blob:saved', duration: 3600 }))
  })

  const hide = () => { doc.hidden = true; listeners.visibilitychange?.forEach(f => f()) }

  async function tapSong() {
    p.playTracks([ep('song', 'music')], 0)
    await settle()
    const a = FakeAudio.last
    a.loaded(200)
    a.currentTime = 42
    await settle()
    return a
  }

  it('starts from the stream at once, without waiting for the download', async () => {
    const a = await tapSong()
    expect(a.src).toBe('u')
    expect(a.paused).toBe(false)
  })

  it('stays on the stream when nothing calls for the memory copy, even after it is ready', async () => {
    const a = await tapSong()
    finish(); await settle()
    expect(a.src).toBe('u')
  })

  it('a stall moves to the memory copy at the same position once it is ready', async () => {
    const a = await tapSong()
    a.fire('waiting')
    await vi.advanceTimersByTimeAsync(3000)
    expect(a.src).toBe('u') // no copy yet: waits for it
    finish(); await settle()
    expect(a.src.startsWith('blob:')).toBe(true)
    a.loaded(200)
    expect(a.currentTime).toBe(42)
    expect(a.paused).toBe(false)
  })

  it('a stall before anything was heard does not switch once the stream is playing', async () => {
    const a = await tapSong()
    a.fire('waiting')
    await vi.advanceTimersByTimeAsync(3000) // want recorded: no copy yet
    a.fire('playing') // the stream started after all
    finish(); await settle()
    expect(a.src).toBe('u')
  })

  it('a new stall while playing still switches', async () => {
    const a = await tapSong()
    a.fire('waiting')
    await vi.advanceTimersByTimeAsync(3000)
    a.fire('playing')
    a.fire('waiting')
    await vi.advanceTimersByTimeAsync(3000)
    finish(); await settle()
    expect(a.src.startsWith('blob:')).toBe(true)
  })

  describe('it says it plays, but the time stays put (#281)', () => {
    /** As in the phone's log: 'playing' at 0:00 with data there, and then nothing */
    async function stuckSong() {
      p.playTracks([ep('song', 'music'), ep('next', 'music')], 0)
      await settle()
      const a = FakeAudio.last
      a.loaded(200)
      a.readyState = 3
      a.fire('waiting')
      a.fire('canplay')
      a.fire('playing')
      return a
    }
    const calls = (a: FakeAudio) => {
      const order: string[] = []
      const play = a.play.bind(a), pause = a.pause.bind(a)
      // Only what changes something: a tap also asks for what the element already does (#279)
      a.play = async () => { if (a.paused) order.push('play'); await play() }
      a.pause = () => { if (!a.paused) order.push('pause'); pause() }
      return order
    }

    it('keeps the loading circle until the time moves', async () => {
      const a = await stuckSong()
      expect(store.getState()).toMatchObject({ playing: true, loading: true })
      a.currentTime = 0.2
      a.fire('timeupdate')
      expect(store.getState()).toMatchObject({ playing: true, loading: false })
    })

    it('pauses and plays by itself, as the listener had to', async () => {
      const a = await stuckSong()
      const order = calls(a)
      await vi.advanceTimersByTimeAsync(2600)
      expect(order).toEqual(['pause', 'play'])
      expect(a.src).toBe('u')
      a.moves()
      expect(store.getState()).toMatchObject({ playing: true, loading: false, needsTap: false })
      await vi.advanceTimersByTimeAsync(20_000)
      expect(order).toEqual(['pause', 'play'])
    })

    it('takes the memory copy when it is there', async () => {
      const a = await stuckSong()
      finish(); await settle()
      await vi.advanceTimersByTimeAsync(2600)
      expect(a.src.startsWith('blob:')).toBe(true)
      expect(a.paused).toBe(false)
    })

    it('then tries a fresh link, then shows Play, and never runs on to the next song', async () => {
      const { extractorApi } = await import('../api/client')
      const lookup = extractorApi.getStreamById as unknown as ReturnType<typeof vi.fn>
      const a = await stuckSong()
      lookup.mockClear()
      await vi.advanceTimersByTimeAsync(2600)
      await vi.advanceTimersByTimeAsync(2600)
      await settle()
      expect(lookup.mock.calls.filter(c => c[0] === 'song')).toHaveLength(1)
      a.fire('playing')
      await vi.advanceTimersByTimeAsync(2600)
      expect(store.getState()).toMatchObject({ index: 0, playing: false, loading: false, needsTap: true })
      expect(a.paused).toBe(true)
      await vi.advanceTimersByTimeAsync(60_000)
      expect(store.getState().index).toBe(0)
      // The tap it asks for gets the same help again
      const order = calls(a)
      await p.toggle()
      a.fire('playing')
      await vi.advanceTimersByTimeAsync(2600)
      expect(order).toEqual(['play', 'pause', 'play'])
    })

    it('a slow connection is waited for: no fresh link while data arrives', async () => {
      const { extractorApi } = await import('../api/client')
      const lookup = extractorApi.getStreamById as unknown as ReturnType<typeof vi.fn>
      const a = await stuckSong()
      const order = calls(a)
      lookup.mockClear()
      for (let s = 1; s <= 10; s++) {
        a.buffered = { length: 1, end: () => s }
        await vi.advanceTimersByTimeAsync(1000)
      }
      expect(order).toEqual(['pause', 'play'])
      expect(lookup.mock.calls.filter(c => c[0] === 'song')).toHaveLength(0)
      expect(store.getState()).toMatchObject({ playing: true, loading: true, needsTap: false })
      a.currentTime = 0.2
      a.fire('timeupdate')
      expect(store.getState()).toMatchObject({ playing: true, loading: false })
    })

    it('data that stops arriving still ends in a fresh link', async () => {
      const { extractorApi } = await import('../api/client')
      const lookup = extractorApi.getStreamById as unknown as ReturnType<typeof vi.fn>
      const a = await stuckSong()
      lookup.mockClear()
      await vi.advanceTimersByTimeAsync(2600)
      a.buffered = { length: 1, end: () => 3 }
      await vi.advanceTimersByTimeAsync(2600)
      expect(lookup.mock.calls.filter(c => c[0] === 'song')).toHaveLength(0)
      await vi.advanceTimersByTimeAsync(2600)
      expect(lookup.mock.calls.filter(c => c[0] === 'song')).toHaveLength(1)
    })

    it('AirPlay gets longer to start', async () => {
      p.playTracks([ep('song', 'music')], 0)
      await settle()
      const a = FakeAudio.last
      Object.assign(a, { webkitCurrentPlaybackTargetIsWireless: true })
      a.loaded(200)
      a.fire('playing')
      const order = calls(a)
      await vi.advanceTimersByTimeAsync(9000)
      expect(order).toEqual([])
      await vi.advanceTimersByTimeAsync(1100)
      expect(order).toEqual(['pause', 'play'])
    })

    it('the circle goes when sound comes back with only a canplay', async () => {
      const a = await tapSong()
      a.moves()
      a.fire('waiting')
      expect(store.getState().loading).toBe(true)
      a.fire('canplay')
      a.currentTime += 0.2
      a.fire('timeupdate')
      expect(store.getState().loading).toBe(false)
    })

    it('offline there is no fresh link to try: it shows Play', async () => {
      const a = await stuckSong()
      vi.stubGlobal('navigator', { userAgent: 'test', onLine: false })
      await vi.advanceTimersByTimeAsync(5300)
      expect(store.getState()).toMatchObject({ index: 0, playing: false, needsTap: true, error: null })
      expect(a.src).toBe('u')
    })

    it('still watches when the pause event comes after it plays again, as in a browser', async () => {
      const a = await stuckSong()
      a.pause = () => { a.paused = true; queueMicrotask(() => a.fire('pause')) }
      await vi.advanceTimersByTimeAsync(5300)
      const { extractorApi } = await import('../api/client')
      const lookup = extractorApi.getStreamById as unknown as ReturnType<typeof vi.fn>
      expect(lookup.mock.calls.filter(c => c[0] === 'song').length).toBeGreaterThan(1)
    })

    it('leaves a pause by the listener alone, with no circle left', async () => {
      const a = await stuckSong()
      const order = calls(a)
      await p.toggle()
      await vi.advanceTimersByTimeAsync(20_000)
      expect(order).toEqual(['pause'])
      expect(store.getState()).toMatchObject({ playing: false, loading: false, needsTap: false })
    })

    it('a seek is not taken for sound', async () => {
      const a = await stuckSong()
      const order = calls(a)
      a.currentTime = 60
      a.fire('seeking')
      a.fire('timeupdate')
      expect(store.getState().loading).toBe(true)
      await vi.advanceTimersByTimeAsync(2600)
      expect(order).toEqual(['pause', 'play'])
    })
  })

  it('the silent clip of the first tap does not end the loading circle (#281)', async () => {
    p.playTracks([ep('song', 'music')], 0)
    const a = FakeAudio.last
    expect(a.src).toMatch(/^data:/)
    a.fire('canplay')
    a.fire('playing')
    expect(store.getState().loading).toBe(true)
  })

  it('a stall whose download has failed gets a fresh link instead of waiting for ever (#281)', async () => {
    const { extractorApi } = await import('../api/client')
    const lookup = extractorApi.getStreamById as unknown as ReturnType<typeof vi.fn>
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 403 })))
    const a = await tapSong()
    lookup.mockClear()
    a.fire('waiting')
    await vi.advanceTimersByTimeAsync(3000)
    await settle()
    expect(lookup.mock.calls.filter(c => c[0] === 'song')).toHaveLength(1)
    a.loaded(200)
    expect(a.currentTime).toBe(42)
    expect(a.paused).toBe(false)
  })

  it('a second tap on the song that is loading is ignored', async () => {
    p.playTracks([ep('song', 'music')], 0)
    await settle()
    const a = FakeAudio.last
    const started = vi.fn()
    a.addEventListener('play', started)
    p.playTracks([ep('song', 'music')], 0)
    await settle()
    expect(started).not.toHaveBeenCalled()
    expect(a.src).toBe('u')
  })

  it('the next song is not looked up until the tapped one is audible', async () => {
    const { extractorApi } = await import('../api/client')
    const lookup = extractorApi.getStreamById as unknown as ReturnType<typeof vi.fn>
    p.playTracks([ep('song', 'music'), ep('next', 'music')], 0)
    await settle()
    const a = FakeAudio.last
    a.loaded(200)
    await settle()
    expect(lookup.mock.calls.some(c => c[0] === 'next')).toBe(false)
    a.fire('playing')
    await settle()
    expect(lookup.mock.calls.some(c => c[0] === 'next')).toBe(true)
  })

  it('a short wait that resolves does not switch', async () => {
    const a = await tapSong()
    finish(); await settle()
    a.fire('waiting')
    await vi.advanceTimersByTimeAsync(1000)
    a.moves()
    await vi.advanceTimersByTimeAsync(5000)
    expect(a.src).toBe('u')
  })

  it('the screen locking before the stream is buffered switches (immediately when the copy is ready)', async () => {
    const a = await tapSong()
    finish(); await settle()
    hide()
    expect(a.src.startsWith('blob:')).toBe(true)
    a.loaded(200)
    expect(a.currentTime).toBe(42)
  })

  it('the screen locking after the stream is fully buffered keeps the stream', async () => {
    const a = await tapSong()
    a.buffered = { length: 1, end: () => 200 }
    finish(); await settle()
    hide()
    expect(a.src).toBe('u')
  })

  it('a seek on a locked screen switches to the memory copy at the seek target', async () => {
    const a = await tapSong()
    a.buffered = { length: 1, end: () => 200 } // fully buffered: hiding alone does not switch
    finish(); await settle()
    hide()
    expect(a.src).toBe('u')
    p.seek(100)
    expect(a.src.startsWith('blob:')).toBe(true)
    a.loaded(200)
    expect(a.currentTime).toBe(100)
  })

  it('a song already in memory plays from memory, as before', async () => {
    ;(await savedSongFile()).mockImplementation(async () => ({ url: 'blob:saved', duration: 3600 }))
    const a = await tapSong()
    expect(a.src).toBe('blob:saved')
  })
})

describe('Safari reports YouTube audio at twice its length (P1)', () => {
  const setPositionState = vi.fn()
  beforeEach(() => {
    setPositionState.mockClear()
    vi.stubGlobal('navigator', { userAgent: 'test', mediaSession: { setPositionState, setActionHandler() {}, metadata: null } })
    vi.stubGlobal('MediaMetadata', class { constructor(public init: unknown) {} })
  })

  it('the progress bar and the lock screen use the known length, not the element\'s', async () => {
    const a = await startPlaying([ep('a', 'music'), ep('b', 'music')]) // known length 3600 s
    a.duration = 7200
    a.fire('durationchange')
    expect(store.getState().duration).toBe(3600)
    expect(setPositionState).toHaveBeenCalled()
    for (const [state] of setPositionState.mock.calls) expect((state as { duration: number }).duration).toBe(3600)
  })

  it('the song ends at its real length and moves on', async () => {
    const a = await startPlaying([ep('a', 'music'), ep('b', 'music')])
    a.duration = 7200
    a.currentTime = 3599.95
    a.fire('timeupdate')
    await flush()
    expect(store.getState().index).toBe(1)
  })
})

describe('the music lookup is the light one (P1)', () => {
  it('asks the server for the music variant of the stream info', async () => {
    const client = await import('../api/client')
    const get = client.extractorApi.getStreamById as unknown as ReturnType<typeof vi.fn>
    get.mockClear()
    const saved = (await import('../offline/files')).savedSongFile as unknown as ReturnType<typeof vi.fn>
    saved.mockImplementation(async () => null)
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline') }))
    p.playTracks([ep('song', 'music')], 0)
    for (let i = 0; i < 60; i++) await Promise.resolve()
    saved.mockImplementation(async () => ({ url: 'blob:saved', duration: 3600 }))
    expect(get).toHaveBeenCalled()
    for (const call of get.mock.calls) expect(call[1]).toBe(true)
  })
})

describe('streaming long episodes (M2b)', () => {
  const fetchSpy = vi.fn(async () => ({ status: 206, headers: new Headers({ 'content-range': 'bytes 0-0/90000000' }), body: null }))
  beforeEach(() => { fetchSpy.mockClear(); vi.stubGlobal('fetch', fetchSpy) })
  const savedSongFile = async () => (await import('../offline/files')).savedSongFile as unknown as ReturnType<typeof vi.fn>
  // Nothing is saved on the phone here
  beforeEach(async () => { (await savedSongFile()).mockImplementation(async () => null) })
  afterEach(async () => { (await savedSongFile()).mockImplementation(async () => ({ url: 'blob:saved', duration: 3600 })) })

  it('plays an episode straight from the server: no whole-file download, no blob', async () => {
    const a = await startPlaying([ep('a')])
    expect(a.src).toBe('u')
    // the only request is the 1-byte range probe, never 1 MB pieces
    for (const [, init] of fetchSpy.mock.calls as unknown as [string, RequestInit][]) {
      expect((init.headers as Record<string, string>).Range).toBe('bytes=0-0')
    }
    expect(store.getState().streamRanges).toBe(true)
  })

  it('does not download the next episode either, only readies its link', async () => {
    await startPlaying([ep('a'), ep('b')])
    await flush()
    for (const [, init] of fetchSpy.mock.calls as unknown as [string, RequestInit][]) {
      expect((init.headers as Record<string, string>).Range).toBe('bytes=0-0')
    }
  })

  it('songs are still downloaded into memory as before', async () => {
    (await savedSongFile()).mockImplementation(async () => ({ url: 'blob:saved', duration: 3600 }))
    const a = await startPlaying([ep('song', 'music')])
    expect(a.src).toBe('blob:saved')
    expect(store.getState().streamRanges).toBeNull()
  })

  it('reloads at the same spot after a network error, with the same speed', async () => {
    const a = await startPlaying([ep('a'), ep('b')])
    p.setRate(1.5)
    a.currentTime = 1234
    a.fire('timeupdate')
    a.fire('error')
    expect(store.getState().loading).toBe(true)
    await vi.advanceTimersByTimeAsync(1000)
    await flush()
    a.loaded(3600)
    expect(a.currentTime).toBe(1234)
    expect(a.playbackRate).toBe(1.5)
    expect(store.getState().index).toBe(0) // did not skip ahead
    expect(store.getState().error).toBeNull()
    expect(a.paused).toBe(false)
  })

  it('a seek whose request fails (browser resets the time to 0) is retried at the seek target', async () => {
    const a = await startPlaying([ep('a')])
    p.seek(2000)
    a.currentTime = 0 // what a browser does when the range request for the seek fails
    a.readyState = 1
    a.fire('timeupdate')
    a.fire('error')
    await vi.advanceTimersByTimeAsync(1000)
    await flush()
    a.loaded(3600)
    expect(a.currentTime).toBe(2000)
  })

  it('waits for the network to come back before reloading', async () => {
    const online: (() => void)[] = []
    vi.stubGlobal('window', { addEventListener: (_: string, fn: () => void) => online.push(fn) })
    vi.stubGlobal('navigator', { onLine: false, userAgent: 'test' })
    const a = await startPlaying([ep('a')])
    a.currentTime = 500
    a.fire('timeupdate')
    const before = a.src
    a.src = 'dead'
    a.fire('error')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(a.src).toBe('dead') // still waiting: offline
    online.forEach(f => f())
    await flush()
    expect(a.src).toBe(before)
    a.loaded(3600)
    expect(a.currentTime).toBe(500)
  })

  it('gives up after repeated failures with an error, and never skips the episode', async () => {
    const a = await startPlaying([ep('a'), ep('b')])
    a.currentTime = 100
    for (let i = 0; i < 7; i++) { // 6 retries, the 7th failure gives up
      a.fire('error')
      await vi.advanceTimersByTimeAsync(20_000)
      await flush()
    }
    expect(store.getState().error).toBe("Couldn't keep playing this episode")
    expect(store.getState().index).toBe(0)
    expect(store.getState().playing).toBe(false)
  })

  it('failures that are far apart do not add up', async () => {
    const a = await startPlaying([ep('a')])
    for (let i = 0; i < 10; i++) {
      a.currentTime = 100 + i * 100
      a.fire('timeupdate')
      a.fire('error')
      await vi.advanceTimersByTimeAsync(20_000)
      await flush()
      a.loaded(3600)
      a.currentTime += 15 // played on for a while after each recovery
      a.fire('timeupdate')
    }
    expect(store.getState().error).toBeNull()
  })

  it('treats a long stall as a dropped connection', async () => {
    const a = await startPlaying([ep('a')])
    a.currentTime = 700
    a.fire('timeupdate')
    a.fire('waiting')
    await vi.advanceTimersByTimeAsync(19_000)
    expect(store.getState().error).toBeNull()
    await vi.advanceTimersByTimeAsync(2_000 + 1_000)
    await flush()
    a.loaded(3600)
    expect(a.currentTime).toBe(700)
  })

  it('a short wait that resolves is not a stall', async () => {
    const a = await startPlaying([ep('a')])
    a.fire('waiting')
    await vi.advanceTimersByTimeAsync(5_000)
    a.moves()
    const src = a.src
    a.src = 'marker'
    await vi.advanceTimersByTimeAsync(60_000)
    expect(a.src).toBe('marker') // never reloaded
    a.src = src
  })

  it('an "ended" far short of the episode length is a cut-off connection, not the end', async () => {
    const a = await startPlaying([ep('a'), ep('b')])
    a.currentTime = 1000
    a.fire('timeupdate')
    a.paused = true
    a.fire('ended')
    await vi.advanceTimersByTimeAsync(1500)
    await flush()
    a.currentTime = 0 // a reloaded source starts from 0 until the engine seeks
    a.loaded(3600)
    expect(store.getState().index).toBe(0)
    expect(a.currentTime).toBe(1000)
  })

  it('a real end advances; and a second early end at the same spot is accepted', async () => {
    const a = await startPlaying([ep('a'), ep('b')])
    a.currentTime = 3590
    a.paused = true
    a.fire('ended')
    await flush()
    expect(store.getState().index).toBe(1)

    // feed length wrong (says 3600, really ends at 1000): retried once, then accepted
    p.jumpTo(0)
    await flush()
    a.loaded(3600)
    a.currentTime = 1000
    a.fire('timeupdate')
    a.paused = true
    a.fire('ended')
    await vi.advanceTimersByTimeAsync(1500)
    await flush()
    a.currentTime = 0
    a.loaded(3600)
    a.fire('timeupdate')
    a.paused = true
    a.fire('ended')
    await flush()
    expect(store.getState().index).toBe(1)
  })

  it('stopping the queue cancels a pending recovery', async () => {
    const a = await startPlaying([ep('a')])
    a.currentTime = 100
    a.fire('error')
    p.clearQueue()
    const src = a.src
    await vi.advanceTimersByTimeAsync(60_000)
    await flush()
    expect(a.src).toBe(src) // '' after clearQueue: nothing reloaded
    expect(store.getState().queue).toEqual([])
  })

  it('a failed first load (offline, expired link) retries instead of skipping to the next episode', async () => {
    const client = await import('../api/client')
    const get = client.extractorApi.getStreamById as unknown as ReturnType<typeof vi.fn>
    get.mockRejectedValueOnce(new Error('offline'))
    p.playTracks([ep('x'), ep('y')])
    await flush()
    await vi.advanceTimersByTimeAsync(3000)
    await flush()
    const a = FakeAudio.last
    expect(a.src).toBe('u')
    expect(store.getState().index).toBe(0)
  })

  it('music error handling is unchanged: a bad song moves on after a pause', async () => {
    const song = (id: string) => ({ id, title: id, artist: 'A', duration: 200, thumbnailUrl: '' })
    p.playTracks([song('x'), song('y')])
    await flush()
    const a = FakeAudio.last
    a.loaded(200)
    a.currentTime = 5
    a.fire('error') // first error: one retry
    await flush()
    a.fire('error') // second: gives up and moves on
    expect(store.getState().error).toBe("Couldn't play this song")
    await vi.advanceTimersByTimeAsync(2600)
    expect(store.getState().index).toBe(1)
  })
})

describe('streamed episodes in Safari', () => {
  const link = `/api/proxy?url=${encodeURIComponent('https://rr1---sn-x.googlevideo.com/videoplayback?mime=audio%2Fmp4&dur=3600')}`
  const playlist = link.replace('/api/proxy', '/api/audio.m3u8')
  const savedSongFile = async () => (await import('../offline/files')).savedSongFile as unknown as ReturnType<typeof vi.fn>
  class SafariAudio extends FakeAudio { canPlayType() { return 'maybe' } }
  beforeEach(async () => {
    vi.stubGlobal('Audio', SafariAudio)
    vi.stubGlobal('navigator', { vendor: 'Apple Computer, Inc.', userAgent: 'iPhone', onLine: true })
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('no probe needed') }))
    ;(await savedSongFile()).mockImplementation(async () => null)
    p.setStreamSourceResolver(async () => link)
  })
  afterEach(async () => { (await savedSongFile()).mockImplementation(async () => ({ url: 'blob:saved', duration: 3600 })) })

  it('play as a playlist and can seek at once', async () => {
    const a = await startPlaying([ep('a')])
    expect(a.src).toBe(playlist)
    expect(store.getState().streamRanges).toBe(true)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('other browsers keep the plain file, also when they say they play playlists', async () => {
    vi.stubGlobal('navigator', { vendor: 'Google Inc.', userAgent: 'Chrome', onLine: true })
    expect((await startPlaying([ep('a')])).src).toBe(link)
  })

  it('a playlist that keeps failing is followed by a try with the plain file, at the same spot', async () => {
    const a = await startPlaying([ep('a')])
    a.currentTime = 500
    a.fire('timeupdate')
    const tried: string[] = []
    for (let i = 0; i < 3; i++) {
      a.fire('error')
      await vi.advanceTimersByTimeAsync(5000)
      await flush()
      tried.push(a.src)
      a.loaded(3600)
      expect(a.currentTime).toBe(500)
    }
    expect(tried).toEqual([playlist, link, playlist])
  })

  it('a copy on the phone still plays from the phone', async () => {
    (await savedSongFile()).mockImplementation(async () => ({ url: 'blob:saved', duration: 3600 }))
    expect((await startPlaying([ep('a')])).src).toBe('blob:saved')
  })
})

describe('episodes saved on the phone', () => {
  const lookups = async () => (await import('../api/client')).extractorApi.getStreamById as unknown as ReturnType<typeof vi.fn>
  const savedSongFile = async () => (await import('../offline/files')).savedSongFile as unknown as ReturnType<typeof vi.fn>
  beforeEach(async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline') }))
    ;(await lookups()).mockClear()
  })
  afterEach(async () => { (await savedSongFile()).mockImplementation(async () => ({ url: 'blob:saved', duration: 3600 })) })

  it('play from the phone, without asking the server for anything', async () => {
    const a = await startPlaying([ep('a'), ep('b')])
    expect(a.src).toBe('blob:saved')
    expect(await lookups()).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
    expect(store.getState().streamRanges).toBe(true) // seeking stays on the lock screen
    expect(store.getState().error).toBeNull()
  })

  it('resume where they were left', async () => {
    progress.record('a', 1200, 3600)
    const a = await startPlaying([ep('a')])
    expect(a.src).toBe('blob:saved')
    expect(a.currentTime).toBe(1200)
  })

  it('are streamed at the same spot when the saved copy will not play', async () => {
    const a = await startPlaying([ep('a')])
    a.currentTime = 500
    a.fire('timeupdate')
    a.fire('error')
    await vi.advanceTimersByTimeAsync(1500)
    await flush()
    a.loaded(3600)
    expect(a.src).toBe('u')
    expect(a.currentTime).toBe(500)
  })

  it('offline, one playback error does not lose the saved copy: it is tried again at the same spot', async () => {
    vi.stubGlobal('window', { addEventListener() {} })
    vi.stubGlobal('navigator', { onLine: false, userAgent: 'test' })
    const a = await startPlaying([ep('a')])
    a.currentTime = 500
    a.fire('timeupdate')
    a.src = 'blob:saved'
    a.fire('error')
    a.currentTime = 0
    await vi.advanceTimersByTimeAsync(1500)
    await flush()
    a.loaded(3600)
    expect(a.src).toBe('blob:saved')
    expect(a.currentTime).toBe(500)
    expect(await lookups()).not.toHaveBeenCalled()
  })

  it('offline, slow phone storage is waited for', async () => {
    vi.stubGlobal('navigator', { onLine: false, userAgent: 'test' })
    ;(await savedSongFile()).mockImplementation(() => new Promise(resolve => { setTimeout(() => resolve({ url: 'blob:saved', duration: 3600 }), 6000) }))
    p.playTracks([ep('a')], 0)
    await vi.advanceTimersByTimeAsync(7000)
    await flush()
    expect(FakeAudio.last.src).toBe('blob:saved')
  })

  it('a copy that failed once still plays when the server cannot be reached', async () => {
    const a = await startPlaying([ep('a')])
    ;(await lookups()).mockRejectedValueOnce(new Error('Network Error'))
    a.fire('error')
    await vi.advanceTimersByTimeAsync(1500)
    await flush()
    expect(await lookups()).toHaveBeenCalledTimes(1)
    expect(a.src).toBe('blob:saved')
  })

  it('are streamed when the phone storage does not answer', async () => {
    (await savedSongFile()).mockImplementation(() => new Promise(() => {}))
    p.playTracks([ep('a')], 0)
    await vi.advanceTimersByTimeAsync(5000)
    await flush()
    expect(FakeAudio.last.src).toBe('u')
  })

  it('a saved copy shorter than expected just ends (it cannot be a dropped connection)', async () => {
    const a = await startPlaying([ep('a'), ep('b')])
    a.currentTime = 3000
    a.fire('ended')
    await flush()
    expect(store.getState().index).toBe(1)
    expect(await lookups()).not.toHaveBeenCalled()
  })
})

describe('similar songs from the queue (#153)', () => {
  const similar = [ep('r1', 'music'), ep('r2', 'music')]
  const ids = () => store.getState().queue.map(t => t.id)

  it('adding puts them at the end and keeps what was queued', async () => {
    const client = await import('../api/client')
    vi.mocked(client.musicApi.radio).mockResolvedValueOnce(similar as never)
    await startPlaying([ep('a', 'music'), ep('b', 'music')])
    await expect(p.addSimilarSongs()).resolves.toBe(2)
    expect(ids()).toEqual(['a', 'b', 'r1', 'r2'])
  })

  it('starting a radio on the same song still replaces what was queued', async () => {
    const client = await import('../api/client')
    vi.mocked(client.musicApi.radio).mockResolvedValueOnce(similar as never)
    await startPlaying([ep('a', 'music'), ep('b', 'music')])
    p.startRadio(ep('a', 'music'))
    await flush()
    expect(ids()).toEqual(['a', 'r1', 'r2'])
  })
})

describe('mark as played from the player (#153)', () => {
  const playAt = async (tracks: ReturnType<typeof ep>[], at = 600) => {
    const a = await startPlaying(tracks)
    a.currentTime = at
    a.fire('timeupdate')
    return a
  }
  const later = (a: FakeAudio) => {
    vi.advanceTimersByTime(2000)
    a.fire('timeupdate')
    a.fire('pause')
  }

  it('stays played when it is the last one: stopped at the start, and further updates and leaving do not undo it', async () => {
    const a = await playAt([ep('a')])
    await p.finishEpisode()
    expect(a.paused).toBe(true)
    expect(a.currentTime).toBe(0)
    later(a)
    expect(progress.get('a')?.done).toBe(true)
    p.clearQueue()
    expect(progress.get('a')?.done).toBe(true)
  })

  it('goes on to the next one, which records as usual', async () => {
    const a = await playAt([ep('a'), ep('b')])
    const done = p.finishEpisode()
    await flush()
    a.loaded(3600)
    await done
    expect(store.getState().index).toBe(1)
    expect(progress.get('a')?.done).toBe(true)
    vi.advanceTimersByTime(2000)
    a.currentTime = 50
    a.fire('timeupdate')
    expect(progress.get('b')?.position).toBe(50)
  })

  it('a paused player moves on but stays paused', async () => {
    const a = await playAt([ep('a'), ep('b')])
    a.pause()
    const done = p.finishEpisode()
    await flush()
    a.loaded(3600)
    await done
    expect(store.getState().index).toBe(1)
    expect(a.paused).toBe(true)
    expect(store.getState().playing).toBe(false)
  })

  it('"repeat one" does not start the same episode again', async () => {
    await playAt([ep('a')])
    store.setState({ repeat: 'one' })
    await p.finishEpisode()
    expect(store.getState().playing).toBe(false)
    expect(progress.get('a')?.done).toBe(true)
  })

  it('an end-of-episode sleep timer stops with the next one ready but paused', async () => {
    const a = await playAt([ep('a'), ep('b')])
    p.sleepAtEndOfTrack()
    const done = p.finishEpisode()
    await flush()
    a.loaded(3600)
    await done
    expect(store.getState().index).toBe(1)
    expect(a.paused).toBe(true)
    expect(store.getState().sleep).toBeNull()
  })

  it('records again once it is sought or played', async () => {
    const a = await playAt([ep('a')])
    await p.finishEpisode()
    p.seek(100)
    a.fire('timeupdate')
    vi.advanceTimersByTime(2000)
    a.fire('timeupdate')
    a.fire('pause')
    expect(progress.get('a')).toMatchObject({ position: 100, done: false })
    await p.finishEpisode()
    await a.play()
    vi.advanceTimersByTime(2000)
    a.currentTime = 200
    a.fire('timeupdate')
    expect(progress.get('a')).toMatchObject({ position: 200, done: false })
  })

  it('does nothing for a song', async () => {
    await playAt([ep('s', 'music')])
    await p.finishEpisode()
    expect(store.getState().playing).toBe(true)
    expect(progress.all()).toEqual({})
  })
})

describe('a stream recovery waiting when playback is stopped for good (#153)', () => {
  const breakStream = async (tracks: ReturnType<typeof ep>[]) => {
    const a = await startPlaying(tracks)
    a.currentTime = 600
    a.fire('timeupdate')
    const client = await import('../api/client')
    const lookup = vi.mocked(client.extractorApi.getStreamById)
    a.fire('error')
    await flush()
    lookup.mockClear()
    return { a, lookup }
  }

  it('marking the last episode as played cancels it; Play then loads from the start', async () => {
    const { a, lookup } = await breakStream([ep('a')])
    await p.finishEpisode()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(lookup).not.toHaveBeenCalled()
    expect(a.paused).toBe(true)
    expect(store.getState().loading).toBe(false)
    expect(progress.get('a')?.done).toBe(true)
    void p.toggle()
    await flush()
    expect(lookup).toHaveBeenCalled()
    a.loaded(3600)
    expect(store.getState().position).toBe(0)
  })

  it('the sleep timer running out cancels it too, keeping the place', async () => {
    const { a, lookup } = await breakStream([ep('a')])
    p.startSleepTimer(0.01)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(a.paused).toBe(true)
    expect(store.getState().loading).toBe(false)
    expect(progress.get('a')?.position).toBe(600)
    void p.toggle()
    await flush()
    expect(lookup).toHaveBeenCalled()
    a.loaded(3600)
    expect(a.currentTime).toBe(600)
  })
})

describe('start radio (#153)', () => {
  it('an empty answer keeps what is up next', async () => {
    await startPlaying([ep('a', 'music'), ep('b', 'music')])
    await expect(p.startRadio(ep('a', 'music'))).resolves.toBe(0)
    expect(store.getState().queue.map(t => t.id)).toEqual(['a', 'b'])
  })

  it('songs found replace what is next, and are counted', async () => {
    const client = await import('../api/client')
    vi.mocked(client.musicApi.radio).mockResolvedValueOnce([ep('r1', 'music')] as never)
    await startPlaying([ep('a', 'music'), ep('b', 'music')])
    await expect(p.startRadio(ep('a', 'music'))).resolves.toBe(1)
    expect(store.getState().queue.map(t => t.id)).toEqual(['a', 'r1'])
  })
})

describe('feed episodes', () => {
  const lookups = async () => vi.mocked((await import('../api/client')).extractorApi.getStreamById)
  const offline = async () => vi.mocked((await import('../offline/files')).savedSongFile)

  it('a paired episode streams its YouTube video', async () => {
    (await offline()).mockRejectedValue(new Error('not saved'))
    const asked = await lookups()
    asked.mockClear()
    await startPlaying([{ ...ep('rss_one'), youtubeId: 'aaaaaaaaaaa' }])
    expect(asked.mock.calls.map(c => c[0])).toEqual(['aaaaaaaaaaa'])
  })

  it('publisher audio streams from the server route, with no YouTube or SponsorBlock lookup', async () => {
    (await offline()).mockRejectedValue(new Error('not saved'))
    const asked = await lookups()
    const sponsor = vi.mocked((await import('../api/sponsorblock')).fetchSponsorSegments)
    asked.mockClear()
    sponsor.mockClear()
    const a = await startPlaying([{ ...ep('rss_two'), youtubeId: null }])
    expect(a.src).toBe('/api/podcasts/episodes/rss_two/audio')
    expect(asked).not.toHaveBeenCalled()
    expect(sponsor).not.toHaveBeenCalled()
  })

  /** A publisher episode the feed lists as 3600 s, with a file of another length */
  const publisher = (id: string) => ({ ...ep(id), youtubeId: null })
  const play = async (file: number) => {
    const a = await (async () => {
      p.playTracks([publisher('rss_a'), publisher('rss_b')], 0)
      await flush()
      const audio = FakeAudio.last
      audio.loaded(file)
      audio.fire('durationchange')
      await flush()
      return audio
    })()
    return a
  }

  it('a longer publisher file is not cut at the length the feed gave', async () => {
    (await offline()).mockRejectedValue(new Error('not saved'))
    const a = await play(3780)
    expect(store.getState().duration).toBe(3780)
    a.currentTime = 3650
    a.fire('timeupdate')
    await flush()
    expect(store.getState().index).toBe(0)
  })

  it('a shorter publisher file ends normally and moves on', async () => {
    (await offline()).mockRejectedValue(new Error('not saved'))
    const a = await play(3400)
    expect(store.getState().duration).toBe(3400)
    a.currentTime = 3400
    a.fire('ended')
    await flush()
    expect(store.getState().index).toBe(1)
  })

  it('a saved publisher episode goes by its file length too', async () => {
    (await offline()).mockResolvedValue({ url: 'blob:publisher', duration: 3600, publisher: true })
    const a = await play(3780)
    expect(a.src).toBe('blob:publisher')
    expect(store.getState().duration).toBe(3780)
    a.currentTime = 3650
    a.fire('timeupdate')
    await flush()
    expect(store.getState().index).toBe(0)
  })
})

describe.each(['music', 'podcast'] as const)('a pause always holds (#153): %s', kind => {
  const lockScreen: Record<string, (() => void) | null> = {}
  beforeEach(() => {
    vi.stubGlobal('navigator', { onLine: true, userAgent: 'test', mediaSession: { setActionHandler: (name: string, h: (() => void) | null) => { lockScreen[name] = h && (() => (h as (d: object) => void)({})) }, setPositionState() {}, metadata: null } })
    vi.stubGlobal('MediaMetadata', class { })
  })
  const list = () => [ep('a', kind), ep('b', kind)]
  /** The next lookup of a track's source waits until the returned function is called */
  const holdSource = async () => {
    const files = await import('../offline/files')
    let release!: () => void
    vi.mocked(files.savedSongFile).mockImplementationOnce(() => new Promise(resolve => { release = () => resolve({ url: 'blob:saved', duration: 3600 } as never) }))
    return () => release()
  }
  const finishLoading = async (a: FakeAudio, release: () => void) => {
    release()
    await flush()
    a.loaded(3600)
    await flush()
  }
  const expectSilent = (a: FakeAudio) => {
    expect(a.paused).toBe(true)
    expect(store.getState().playing).toBe(false)
    expect(store.getState().loading).toBe(false)
  }

  it('the sleep timer running out while the next track is looked up: it loads and stays paused', async () => {
    const a = await startPlaying(list())
    p.startSleepTimer(0.01)
    const release = await holdSource()
    void p.next(false)
    await flush()
    await vi.advanceTimersByTimeAsync(2000)
    await finishLoading(a, release)
    expect(store.getState().index).toBe(1)
    expectSilent(a)
  })

  it('a lock screen pause while the next track is looked up: the same', async () => {
    const a = await startPlaying(list())
    const release = await holdSource()
    void p.next(false)
    await flush()
    lockScreen.pause!()
    await finishLoading(a, release)
    expectSilent(a)
  })

  it("the player's button while a track loads to play is a pause; a second tap plays", async () => {
    const release = await holdSource()
    p.playTracks(list())
    await flush()
    const a = FakeAudio.last
    void p.toggle()
    await finishLoading(a, release)
    expectSilent(a)
    void p.toggle()
    await flush()
    expect(a.paused).toBe(false)
  })

  it('two taps while it loads leave it playing', async () => {
    const release = await holdSource()
    p.playTracks(list())
    await flush()
    const a = FakeAudio.last
    void p.toggle()
    void p.toggle()
    await finishLoading(a, release)
    expect(a.paused).toBe(false)
  })

  it('a stream that breaks after a pause reloads without sound', async () => {
    const a = await startPlaying(list())
    a.currentTime = 600
    a.fire('timeupdate')
    lockScreen.pause!()
    a.fire('error')
    await flush()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(a.paused).toBe(true)
    expect(store.getState().playing).toBe(false)
  })

  /** The app's own listener for any video starting */
  const videoStarts = () => {
    class Video extends EventTarget {
      paused = false
      muted = false
      isConnected = true
      constructor(readonly picture = false) { super() }
      hasAttribute(name: string) { return this.picture && name === 'data-episode-picture' }
      pause() { this.paused = true }
    }
    vi.stubGlobal('HTMLVideoElement', Video)
    vi.stubGlobal('window', { addEventListener() {} })
    let listener!: (e: { target: unknown }) => void
    vi.stubGlobal('document', { hidden: false, querySelectorAll: () => [], addEventListener: (name: string, l: typeof listener) => { if (name === 'play') listener = l } })
    p.initMusicPlayer()
    return Object.assign((picture = false) => listener({ target: new Video(picture) }),
      { other: (target: unknown) => listener({ target }) })
  }

  it("the Downloads page's own sound player takes over from the song", async () => {
    const { leaderIs } = await import('../utils/leader')
    const start = videoStarts()
    const a = await startPlaying(list())
    class Sound extends EventTarget {
      paused = false
      muted = false
      isConnected = true
      hasAttribute(name: string) { return name === 'data-local-player' }
      pause() { this.paused = true }
    }
    vi.stubGlobal('HTMLAudioElement', Sound)
    const local = new Sound()
    start.other(local)
    expect(a.paused).toBe(true)
    expect(leaderIs(local as unknown as HTMLMediaElement)).toBe(true)
  })

  it.each<[string, () => unknown]>([
    ['the sleep timer running out', () => vi.advanceTimersByTime(10 * 60_000)],
    ['clearing the queue', () => p.clearQueue()],
  ])('%s while a video plays leaves the page at playing', async (_, stop) => {
    const session = { playbackState: 'none', setActionHandler() {}, setPositionState() {}, metadata: null }
    vi.stubGlobal('navigator', { onLine: true, userAgent: 'test', mediaSession: session })
    const start = videoStarts()
    const a = await startPlaying(list())
    p.startSleepTimer(10)
    start()
    expect(session.playbackState).toBe('playing')
    const pause = vi.spyOn(a, 'pause')
    stop()
    expect(pause).not.toHaveBeenCalled()
    expect(session.playbackState).toBe('playing')
  })

  it('a page video starting while a track loads holds it back', async () => {
    const start = videoStarts()
    const release = await holdSource()
    p.playTracks(list())
    await flush()
    const a = FakeAudio.last
    a.paused = true // nothing is sounding yet
    start()
    await finishLoading(a, release)
    expectSilent(a)
  })

  it("the episode's own picture starting pauses nothing", async () => {
    const start = videoStarts()
    const a = await startPlaying(list())
    start(true)
    expect(a.paused).toBe(false)
    start()
    expect(a.paused).toBe(true)
  })

  it("a pause while the next track is looked up keeps the old track's time out of it", async () => {
    const a = await startPlaying(list())
    a.currentTime = 600
    const release = await holdSource()
    void p.next(false)
    await flush()
    lockScreen.pause!()
    expect(store.getState().resumeAt).toBe(0)
    release()
  })

  if (kind === 'podcast') {
    it('a lock screen pause during a recovery wait: no restart, and Play goes on from the same place', async () => {
      const a = await startPlaying(list())
      a.currentTime = 600
      a.fire('timeupdate')
      a.fire('error')
      await flush()
      lockScreen.pause!()
      await vi.advanceTimersByTimeAsync(60_000)
      a.loaded(3600)
      await flush()
      expectSilent(a)
      expect(a.currentTime).toBe(600)
      void p.toggle()
      await flush()
      expect(a.paused).toBe(false)
      expect(a.currentTime).toBe(600)
    })

    it('an episode cut off early is reloaded and plays on, though the element says paused', async () => {
      const a = await startPlaying(list())
      const files = await import('../offline/files')
      vi.mocked(files.savedSongFile).mockResolvedValue(undefined as never)
      a.src = 'https://x/stream'
      a.currentTime = 600
      a.fire('timeupdate')
      a.paused = true // a browser already says so when 'ended' fires
      store.setState({ playing: false })
      a.fire('ended')
      await flush()
      await vi.advanceTimersByTimeAsync(60_000)
      expect(a.paused).toBe(false)
      vi.mocked(files.savedSongFile).mockResolvedValue({ url: 'blob:saved', duration: 3600 } as never)
    })
  } else {
    it('a song that fails at its start is retried once, then skipped', async () => {
      const a = await startPlaying(list())
      a.fire('error')
      await flush()
      a.fire('error')
      await flush()
      expect(store.getState().error).toBeTruthy()
      await vi.advanceTimersByTimeAsync(5000)
      expect(store.getState().index).toBe(1)
    })

    it('a song that cannot be played, paused before it moves on: it stays', async () => {
      const a = await startPlaying(list())
      a.currentTime = 10 // a retry from 0 counts as a fresh start and is retried again
      a.fire('error')
      await flush()
      a.fire('error')
      await flush()
      expect(store.getState().error).toBeTruthy()
      lockScreen.pause!()
      await vi.advanceTimersByTimeAsync(5000)
      expect(store.getState().index).toBe(0)
      expect(a.paused).toBe(true)
    })
  }
})

describe('removing the download of what is playing (#182)', () => {
  /** Plays `track` from its saved copy, 100 s in */
  afterEach(async () => {
    const { savedSongFile } = await import('../offline/files')
    vi.mocked(savedSongFile).mockResolvedValue({ url: 'blob:saved', duration: 3600 })
  })
  function init(onLine = true) {
    vi.stubGlobal('navigator', { onLine, userAgent: 'test' })
    vi.stubGlobal('window', { addEventListener() {} })
    p.initMusicPlayer()
  }
  async function playSaved(kind: 'podcast' | 'music') {
    init()
    const a = await startPlaying([ep('a', kind)])
    expect(a.src).toBe('blob:saved')
    a.currentTime = 100
    return a
  }
  async function remove(id: string) {
    const { savedSongFile } = await import('../offline/files')
    vi.mocked(savedSongFile).mockResolvedValue(null)
    const { savedSongRemoved } = await import('../offline/removed')
    savedSongRemoved(id)
    await flush()
  }

  it.each(['music', 'podcast'] as const)('carries on from the stream at the same spot (%s)', async kind => {
    const a = await playSaved(kind)
    await remove('a')
    expect(a.src).not.toBe('blob:saved')
    expect(a.src).toBeTruthy()
    a.loaded(3600)
    await flush()
    expect(a.currentTime).toBe(100)
    expect(a.paused).toBe(false)
  })

  it('offline it stops and says why', async () => {
    const a = await playSaved('music')
    vi.stubGlobal('navigator', { onLine: false, userAgent: 'test' })
    await remove('a')
    expect(a.src).toBe('')
    expect(a.paused).toBe(true)
    expect(store.getState()).toMatchObject({ playing: false, resumeAt: 100 })
    expect(store.getState().error).toContain('Removed from this device')
  })

  it('paused, it stays paused and Play loads it from the stream', async () => {
    const a = await playSaved('music')
    void p.toggle()
    await remove('a')
    expect(a.src).toBe('')
    expect(a.paused).toBe(true)
    void p.toggle()
    await flush()
    a.loaded(3600)
    await flush()
    expect(a.src).not.toBe('blob:saved')
    expect(a.paused).toBe(false)
    expect(a.currentTime).toBe(100)
  })

  it('leaves a finished episode marked as played', async () => {
    const a = await playSaved('podcast')
    a.currentTime = 3600
    void p.next(true) // the end of the queue: paused at 0:00
    await flush()
    expect(progress.get('a')?.done).toBe(true)
    await remove('a')
    expect(progress.get('a')?.done).toBe(true)
  })

  it('discards a saved file that is removed while it is being read', async () => {
    init()
    const { savedSongFile } = await import('../offline/files')
    let finishRead!: () => void
    vi.mocked(savedSongFile).mockImplementationOnce(() =>
      new Promise(resolve => { finishRead = () => resolve({ url: 'blob:saved', duration: 3600 }) }))
    p.playTracks([ep('a', 'music')])
    await flush()
    await remove('a')
    finishRead()
    await flush()
    expect(FakeAudio.last.src).toBeTruthy()
    expect(FakeAudio.last.src).not.toBe('blob:saved')
  })

  it('does not reuse the copy of a removed item that was not playing', async () => {
    init()
    const a = await startPlaying([ep('a', 'music'), ep('b', 'music')])
    void p.next(false)
    await flush()
    await remove('a')
    p.jumpTo(0)
    await flush()
    expect(a.src).not.toBe('blob:saved')
  })
})

describe('seen and controlled from another device (#162)', () => {
  /** Episodes come from the server, so that a test can hold the lookup up */
  const noSavedCopies = async () => {
    vi.mocked((await import('../offline/files')).savedSongFile).mockResolvedValue(null as never)
  }

  it('says nothing of a song left from an earlier visit, or after the queue is cleared', async () => {
    store.setState({ queue: [ep('a', 'music')], index: 0 })
    expect(p.nowPlayingHere()).toBeNull()
    p.playTracks([ep('a', 'music')])
    await flush()
    expect(p.nowPlayingHere()).toBeNull() // asked for, not heard yet
    FakeAudio.last.moves()
    expect(p.nowPlayingHere()).toMatchObject({ track: { id: 'a' }, playing: true, blocked: false })
    p.clearQueue()
    expect(p.nowPlayingHere()).toBeNull()
  })

  it('names the next song, not the time of the last one, while it is looked up', async () => {
    await noSavedCopies()
    p.playTracks([ep('a'), ep('b')])
    await flush()
    FakeAudio.last.loaded(3600)
    FakeAudio.last.moves(100)
    p.setStreamSourceResolver(() => new Promise(() => {}))
    void p.next()
    expect(p.nowPlayingHere()).toMatchObject({ track: { id: 'b' }, position: 0, playing: true })
  })

  it('pauses during a lookup, so that the song does not start', async () => {
    await noSavedCopies()
    p.playTracks([ep('a'), ep('b')])
    await flush()
    FakeAudio.last.moves()
    let answer!: (url: string) => void
    p.setStreamSourceResolver(() => new Promise(resolve => { answer = resolve }))
    void p.next()
    await flush()
    p.pauseFromAnotherDevice()
    answer('https://x/b.m4a')
    await flush()
    expect(FakeAudio.last.paused).toBe(true)
    expect(p.nowPlayingHere()!.playing).toBe(false)
  })

  it('plays without using up the unlock that only a tap can give', async () => {
    store.setState({ queue: [ep('a', 'music')], index: 0 })
    const played: string[] = []
    const real = FakeAudio.prototype.play
    vi.spyOn(FakeAudio.prototype, 'play').mockImplementation(async function (this: FakeAudio) {
      played.push(this.src)
      return real.call(this)
    })
    await p.playFromAnotherDevice()
    await flush()
    expect(played.some(src => src.startsWith('data:'))).toBe(false)
    p.clearQueue()
    played.length = 0
    p.playTracks([ep('a', 'music')]) // the first real tap still unlocks
    expect(played[0]?.startsWith('data:')).toBe(true)
  })

  it('does not call a broken one playing', async () => {
    p.playTracks([ep('a', 'music')])
    await flush()
    FakeAudio.last.moves()
    store.setState({ playing: false, error: "Couldn't play this song" })
    expect(p.nowPlayingHere()!.playing).toBe(false)
  })

  it('gives the saved spot of an episode before the jump to it has settled', async () => {
    progress.record('b', 600, 3600)
    p.playTracks([ep('a'), ep('b')])
    await flush()
    FakeAudio.last.moves()
    void p.next()
    await flush()
    expect(p.nowPlayingHere()).toMatchObject({ track: { id: 'b' }, position: 600 })
  })

  it('tells who listens of the player events, never those of the unlocking clip', async () => {
    const seen: string[] = []
    p.onPlayerEvent(name => seen.push(name))
    p.playTracks([ep('a', 'music')])
    expect(seen).toEqual([])
    await flush()
    FakeAudio.last.moves()
    expect(seen).toContain('timeupdate')
  })
})
