/** The player's progress interface: with a keeper registered, without one, and where the app registers it */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import app from '../App.tsx?raw'

const { log } = vi.hoisted(() => ({ log: vi.fn() }))
vi.mock('./diagnostics', () => ({ musicLog: log }))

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

let p: typeof import('./player')
let progress: typeof import('./playbackProgress')

beforeEach(async () => {
  vi.resetModules()
  vi.useFakeTimers()
  log.mockClear()
  vi.stubGlobal('Audio', FakeAudio)
  vi.stubGlobal('localStorage', { getItem: () => null, setItem() {}, removeItem() {} })
  vi.stubGlobal('document', { hidden: false, querySelectorAll: () => [], addEventListener() {} })
  vi.stubGlobal('location', { href: 'http://localhost/' })
  p = await import('./player')
  progress = await import('./playbackProgress')
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

async function load(id: string) {
  p.playTracks([ep(id)])
  await flush()
  const a = FakeAudio.last
  a.loaded(3600)
  await flush()
  return a
}

const missing = () => log.mock.calls.filter(c => c[0] === 'no progress keeper').length

describe('playback progress', () => {
  it('starts an episode where the registered keeper says', async () => {
    progress.setPlaybackProgress({
      get: () => undefined, resumePosition: () => 700,
      record() {}, markDone() {}, flush() {}, flushIfDue() {},
    })
    const a = await load('a')
    expect(a.currentTime).toBe(700)
    expect(missing()).toBe(0)
  })

  it('plays from 0 with no keeper, and says so once', async () => {
    const a = await load('a')
    expect(a.currentTime).toBe(0)
    expect(a.paused).toBe(false)
    a.currentTime = 600
    a.fire('timeupdate')
    a.pause()
    expect(missing()).toBe(1)
  })

  it('is registered by App at module level, not in an effect', () => {
    expect(app).toMatch(/^setPlaybackProgress\(episodeProgress\)$/m)
  })
})
