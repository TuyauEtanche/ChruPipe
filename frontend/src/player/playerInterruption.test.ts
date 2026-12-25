/**
 * Audio interruptions in the engine, driven by a fake <audio> element and a
 * fake navigator.audioSession. Real iOS/Safari interruptions (calls, Siri)
 * are NOT covered here; they need a device.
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
  static instances = 0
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
  error: unknown = null
  networkState = 0
  playCalls = 0
  playError: string | null = null
  constructor() { super(); FakeAudio.last = this; FakeAudio.instances++ }
  setAttribute() {}
  removeAttribute() { this.src = '' }
  load() {}
  async play() {
    this.playCalls++
    if (this.playError) { const e = new Error('x'); e.name = this.playError; throw e }
    this.paused = false
    this.fire('play')
  }
  pause() { if (!this.paused) { this.paused = true; this.fire('pause') } }
  fire(name: string) { this.dispatchEvent(new Event(name)) }
  loaded(duration: number) { this.duration = duration; this.readyState = 4; this.fire('loadedmetadata') }
}

/** navigator.audioSession: a state and a 'statechange' event */
class FakeSession extends EventTarget {
  state = 'active'
  set(state: string) { this.state = state; this.dispatchEvent(new Event('statechange')) }
  listeners = 0
  addEventListener(...args: Parameters<EventTarget['addEventListener']>) { this.listeners++; super.addEventListener(...args) }
}

const track = (id: string, kind: 'podcast' | 'music' = 'music') =>
  ({ id, title: id, artist: 'A', duration: 3600, thumbnailUrl: '', kind })
const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve() }

const memory = new Map<string, string>()
const fakeStorage = {
  getItem: (k: string) => memory.get(k) ?? null,
  setItem: (k: string, v: string) => { memory.set(k, String(v)) },
  removeItem: (k: string) => { memory.delete(k) },
  clear: () => memory.clear(),
}

let p: typeof import('./player')
let store: typeof import('./useMusicStore')['useMusicStore']
let session: FakeSession

beforeEach(async () => {
  vi.resetModules()
  vi.useFakeTimers()
  FakeAudio.instances = 0
  session = new FakeSession()
  vi.stubGlobal('Audio', FakeAudio)
  memory.clear()
  vi.stubGlobal('localStorage', fakeStorage)
  vi.stubGlobal('document', { hidden: false, querySelectorAll: () => [], addEventListener() {} })
  vi.stubGlobal('window', { addEventListener() {} })
  vi.stubGlobal('navigator', { userAgent: 'test', onLine: true, audioSession: session })
  vi.stubGlobal('location', { href: 'http://localhost/' })
  p = await import('./player')
  store = (await import('./useMusicStore')).useMusicStore
  store.setState({ queue: [], index: -1, rate: 1, sleep: null, resumeAt: 0 })
  p.initMusicPlayer()
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

async function playing(tracks = [track('a'), track('b')], start = 0) {
  p.playTracks(tracks, start)
  await flush()
  const a = FakeAudio.last
  a.loaded(3600)
  await flush()
  a.currentTime = 120
  return a
}

/** What the browser does: pauses the element, then reports the interruption */
const interrupt = (a: FakeAudio) => { a.pause(); session.set('interrupted') }

describe('audio interruptions', () => {
  it('while playing: pauses, keeps queue and position, and resumes when it ends', async () => {
    const a = await playing()
    interrupt(a)
    await flush()
    expect(store.getState()).toMatchObject({ playing: false, index: 0, resumeAt: 120 })
    expect(store.getState().queue).toHaveLength(2)
    const calls = a.playCalls
    session.set('active')
    await flush()
    expect(a.paused).toBe(false)
    expect(a.playCalls).toBe(calls + 1)
    expect(store.getState()).toMatchObject({ playing: true, index: 0 })
    expect(a.currentTime).toBe(120)
  })

  it('works when "interrupted" arrives before the element pauses', async () => {
    const a = await playing()
    session.set('interrupted')
    a.pause()
    session.set('active')
    await flush()
    expect(a.paused).toBe(false)
  })

  it('while already paused: nothing resumes', async () => {
    const a = await playing()
    p.toggle() // user pause
    await flush()
    const calls = a.playCalls
    session.set('interrupted')
    session.set('active')
    await flush()
    expect(a.playCalls).toBe(calls)
    expect(a.paused).toBe(true)
    expect(store.getState().playing).toBe(false)
  })

  it('a user pause right before the interruption is not undone', async () => {
    const a = await playing()
    await p.toggle() // pause
    session.set('interrupted')
    session.set('active')
    await flush()
    expect(a.paused).toBe(true)
  })

  it('the user pausing (lock screen / toggle) during the interruption cancels the resume', async () => {
    const a = await playing()
    interrupt(a)
    await a.play() // something started it again…
    await p.toggle() // …and the user paused
    const calls = a.playCalls
    session.set('active')
    await flush()
    expect(a.playCalls).toBe(calls)
    expect(a.paused).toBe(true)
  })

  it('the user changing track during the interruption plays that track once, not twice', async () => {
    const a = await playing()
    interrupt(a)
    await p.next(false) // user taps next: loads b and plays it
    await flush()
    a.loaded(3600)
    await flush()
    expect(store.getState().index).toBe(1)
    const calls = a.playCalls
    session.set('active')
    await flush()
    expect(a.playCalls).toBe(calls)
    expect(store.getState().index).toBe(1)
  })

  it('a track change during the interruption that the system refuses is not force-started afterwards', async () => {
    const a = await playing()
    interrupt(a)
    a.playError = 'NotAllowedError' // the new track's play() is refused while interrupted
    p.jumpTo(1)
    await flush()
    a.loaded(3600)
    await flush()
    expect(store.getState()).toMatchObject({ index: 1, needsTap: true, playing: false })
    const calls = a.playCalls
    a.playError = null
    session.set('active')
    await flush()
    expect(a.playCalls).toBe(calls) // the old resume was cancelled; the user taps play
    expect(store.getState().index).toBe(1)
  })

  it('end of the sleep timer while interrupted is respected', async () => {
    const a = await playing()
    interrupt(a)
    p.startSleepTimer(1)
    vi.advanceTimersByTime(61_000)
    a.currentTime = 121
    a.fire('timeupdate')
    session.set('active')
    await flush()
    expect(a.paused).toBe(true)
  })

  it('repeated signals resume exactly once and add no listeners', async () => {
    const a = await playing()
    p.initMusicPlayer()
    p.initMusicPlayer()
    expect(session.listeners).toBe(1)
    interrupt(a)
    session.set('interrupted')
    session.set('interrupted')
    const calls = a.playCalls
    session.set('active')
    session.set('active')
    session.set('active')
    await flush()
    expect(a.playCalls).toBe(calls + 1)
    expect(FakeAudio.instances).toBe(1)
  })

  it('two interruptions in a row both recover', async () => {
    const a = await playing()
    interrupt(a); session.set('active'); await flush()
    expect(a.paused).toBe(false)
    interrupt(a); session.set('active'); await flush()
    expect(a.paused).toBe(false)
  })

  it('a refused resume (autoplay rules) leaves a tap prompt and intact state', async () => {
    const a = await playing()
    interrupt(a)
    a.playError = 'NotAllowedError'
    session.set('active')
    await flush()
    expect(a.paused).toBe(true)
    expect(store.getState()).toMatchObject({ playing: false, needsTap: true, index: 0, resumeAt: 120 })
    expect(store.getState().queue).toHaveLength(2)
  })

  it('any other resume failure stays paused, with queue and position untouched, and is not retried', async () => {
    const a = await playing()
    interrupt(a)
    a.playError = 'AbortError'
    const calls = a.playCalls
    session.set('active')
    await flush()
    vi.advanceTimersByTime(60_000)
    await flush()
    expect(a.playCalls).toBe(calls + 1)
    expect(store.getState()).toMatchObject({ playing: false, index: 0, resumeAt: 120, loading: false })
    expect(store.getState().queue).toHaveLength(2)
  })

  it('an element that lost its source is reloaded at the saved spot', async () => {
    const a = await playing()
    interrupt(a)
    a.src = ''
    session.set('active')
    await flush()
    a.loaded(3600)
    await flush()
    expect(a.src).not.toBe('')
    expect(a.paused).toBe(false)
    expect(store.getState().index).toBe(0)
  })

  it('the queue being cleared during the interruption is not resurrected', async () => {
    const a = await playing()
    interrupt(a)
    p.clearQueue()
    const calls = a.playCalls
    session.set('active')
    await flush()
    expect(a.playCalls).toBe(calls)
    expect(store.getState().queue).toHaveLength(0)
  })

  it('tab hiding or focus changes are not interruptions', async () => {
    const a = await playing()
    vi.stubGlobal('document', { hidden: true, querySelectorAll: () => [], addEventListener() {} })
    a.fire('timeupdate')
    expect(a.paused).toBe(false)
    expect(store.getState().playing).toBe(true)
  })

  it('a pause with no interruption signal (headphones unplugged) is never auto-resumed', async () => {
    const a = await playing()
    a.pause()
    vi.advanceTimersByTime(10_000)
    session.set('active')
    await flush()
    expect(a.paused).toBe(true)
    expect(store.getState().playing).toBe(false)
  })

  it('a stale system pause does not make a later interruption resume', async () => {
    const a = await playing()
    a.pause() // headphones
    vi.advanceTimersByTime(10_000)
    session.set('interrupted')
    session.set('active')
    await flush()
    expect(a.paused).toBe(true)
  })

  it('interrupted → inactive → active: waits for active, resumes once', async () => {
    const a = await playing()
    interrupt(a)
    const calls = a.playCalls
    session.set('inactive')
    await flush()
    expect(a.playCalls).toBe(calls)
    expect(a.paused).toBe(true)
    session.set('active')
    await flush()
    expect(a.playCalls).toBe(calls + 1)
    expect(a.paused).toBe(false)
  })

  it('inactive alone (never interrupted) does nothing', async () => {
    const a = await playing()
    a.pause()
    const calls = a.playCalls
    session.set('inactive')
    session.set('active')
    await flush()
    expect(a.playCalls).toBe(calls)
    expect(a.paused).toBe(true)
  })

  it('browser resumes by itself before "active": no second play, state intact', async () => {
    const a = await playing()
    interrupt(a)
    await a.play() // the browser restarts the element
    const calls = a.playCalls
    session.set('active')
    await flush()
    expect(a.playCalls).toBe(calls)
    expect(a.paused).toBe(false)
    expect(store.getState()).toMatchObject({ playing: true, index: 0 })
  })

  it('browser resumes by itself right after "active": the app has resumed first, still one playback', async () => {
    const a = await playing()
    interrupt(a)
    session.set('active')
    await flush()
    await a.play() // late browser-managed resume: already playing
    expect(a.paused).toBe(false)
    expect(store.getState().playing).toBe(true)
    expect(FakeAudio.instances).toBe(1)
    // and a later headphone pause is still not auto-resumed
    a.pause()
    vi.advanceTimersByTime(10_000)
    session.set('interrupted')
    session.set('active')
    await flush()
    expect(a.paused).toBe(true)
  })

  it('audioSession without a state property is ignored: no listener', async () => {
    vi.resetModules()
    const bare = new FakeSession() as unknown as { state?: string; listeners: number }
    delete bare.state
    vi.stubGlobal('navigator', { userAgent: 'test', onLine: true, audioSession: bare })
    const q = await import('./player')
    expect(() => q.initMusicPlayer()).not.toThrow()
    expect(bare.listeners).toBe(0)
  })

  it('browsers without audioSession keep working', async () => {
    vi.resetModules()
    vi.stubGlobal('navigator', { userAgent: 'test', onLine: true })
    const q = await import('./player')
    expect(() => q.initMusicPlayer()).not.toThrow()
  })

  it('podcast progress is kept across an interruption', async () => {
    const a = await playing([track('ep', 'podcast')])
    a.currentTime = 500
    interrupt(a)
    session.set('active')
    await flush()
    expect(a.currentTime).toBe(500)
    expect(a.paused).toBe(false)
  })
})
