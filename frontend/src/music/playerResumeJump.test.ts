/** Resuming an episode: the jump to the saved position is checked, because Safari can drop it */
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

const ep = (id: string, kind: 'podcast' | 'music' = 'podcast'): import('../types').MusicTrack =>
  ({ id, title: id, artist: 'Show', duration: 3600, thumbnailUrl: '', kind })

const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve() }

const memory = new Map<string, string>()
const KEY = 'chrupipe-episode-progress:user-1'
let p: typeof import('./player')
let progress: typeof import('../features/podcast/episodeProgress')['episodeProgress']

beforeEach(async () => {
  vi.resetModules()
  vi.useFakeTimers()
  memory.clear()
  // As written by the version before synchronization: plain entries, no token or epoch
  memory.set(KEY, JSON.stringify({ a: { position: 700, duration: 3600, at: 1 } }))
  vi.stubGlobal('Audio', FakeAudio)
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => memory.get(k) ?? null,
    setItem: (k: string, v: string) => { memory.set(k, v) },
    removeItem: (k: string) => { memory.delete(k) },
  })
  vi.stubGlobal('document', { hidden: false, querySelectorAll: () => [], addEventListener() {} })
  vi.stubGlobal('location', { href: 'http://localhost/' })
  p = await import('./player')
  progress = (await import('../features/podcast/episodeProgress')).episodeProgress
  ;(await import('./playbackProgress')).setPlaybackProgress(progress)
  progress.bind(1)
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

async function load() {
  p.playTracks([ep('a')])
  await flush()
  const a = FakeAudio.last
  a.loaded(3600)
  await flush()
  return a
}

/** Playback reaches `time` */
function tick(a: FakeAudio, time: number) {
  a.currentTime = time
  vi.advanceTimersByTime(2000)
  a.fire('timeupdate')
}

describe('resuming from progress saved by an older version', () => {
  it('jumps there and keeps saving', async () => {
    const a = await load()
    expect(a.currentTime).toBe(700)
    tick(a, 701)
    tick(a, 710)
    expect(progress.get('a')?.position).toBe(710)
  })

  it('jumps again when the browser drops the jump, without saving the start over it', async () => {
    const a = await load()
    tick(a, 1) // played from the start instead
    expect(a.currentTime).toBe(700)
    expect(progress.get('a')?.position).toBe(700)
    a.pause()
    expect(progress.get('a')?.position).toBe(700)
  })

  it('keeps trying while the stream is not ready, however often the time updates', async () => {
    const a = await load()
    for (let ms = 250; ms <= 3000; ms += 250) {
      a.currentTime = ms / 1000
      vi.advanceTimersByTime(250)
      a.fire('timeupdate')
    }
    expect(progress.get('a')?.position).toBe(700)
    tick(a, 4) // by now the browser accepts it
    expect(a.currentTime).toBe(700)
  })

  it('gives up after ten tries and then saves what is heard', async () => {
    const a = await load()
    for (let i = 1; i <= 11; i++) tick(a, i)
    expect(a.currentTime).toBe(11)
    tick(a, 20)
    expect(progress.get('a')?.position).toBe(20)
  })

  it('does not use tries up while paused', async () => {
    const a = await load()
    tick(a, 1)
    a.pause()
    vi.advanceTimersByTime(20_000)
    await a.play()
    tick(a, 2)
    expect(a.currentTime).toBe(700)
    expect(progress.get('a')?.position).toBe(700)
  })

  it('keeps the saved place when the stream breaks before the jump works', async () => {
    const a = await load()
    tick(a, 1)
    a.currentTime = 1 // the jump was refused
    a.fire('timeupdate')
    a.fire('error')
    await vi.advanceTimersByTimeAsync(10_000)
    a.loaded(3600)
    await flush()
    expect(progress.get('a')?.position).toBe(700)
    expect(a.currentTime).toBe(700)
  })

  it('counts a jump to the end of a shorter file as done', async () => {
    p.playTracks([ep('a')])
    await flush()
    const a = FakeAudio.last
    a.loaded(600)
    await flush()
    a.currentTime = 600 // the browser stops at the end
    Object.assign(a, { ended: true, paused: true })
    a.fire('timeupdate')
    expect(a.currentTime).toBe(600)
    Object.assign(a, { ended: false, paused: false })
    tick(a, 30) // nothing pulls it back afterwards
    expect(a.currentTime).toBe(30)
  })

  it("does not pull the listener back after their own seek", async () => {
    const a = await load()
    p.seek(30)
    tick(a, 31)
    expect(a.currentTime).toBe(31)
    expect(progress.get('a')?.position).toBe(31)
  })
})
