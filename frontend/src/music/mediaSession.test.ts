/**
 * Media Session per playback kind, driven through a controllable fake
 * navigator.mediaSession and a fake <audio>. Real lock screens (iOS, Android,
 * desktop media keys) are NOT covered here.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { plannedActions } from './mediaSessionPlan'

const ranges = vi.hoisted(() => ({ value: { ranges: true, size: 1e6 } as { ranges: boolean; size: number } | null }))
vi.mock('./rangeProbe', () => ({ probeRangeSupport: vi.fn(async () => ranges.value) }))
vi.mock('../api/client', () => ({
  extractorApi: { getStreamById: vi.fn(async () => ({ duration: 3600, audioStreams: [{ url: 'https://x/a.m4a', mimeType: 'audio/mp4', bitrate: 1 }] })) },
  musicApi: { radio: vi.fn(async () => []) },
}))
vi.mock('../api/sponsorblock', () => ({ fetchSponsorSegments: vi.fn(async () => []) }))
vi.mock('../offline/files', () => ({ savedSegments: vi.fn(async () => undefined), savedSongFile: vi.fn(async () => ({ url: 'blob:saved', duration: 3600 })) }))
vi.mock('../utils/playback', () => ({ pickAudioStream: () => ({ url: 'u' }), proxyMediaUrl: (u: string) => u }))

class FakeAudio extends EventTarget {
  static last: FakeAudio
  src = ''; currentTime = 0; duration = NaN; paused = true; seeking = false; readyState = 0
  volume = 1; preload = ''; playbackRate = 1; defaultPlaybackRate = 1; error = null; networkState = 0
  constructor() { super(); FakeAudio.last = this }
  setAttribute() {}
  removeAttribute() { this.src = '' }
  load() {}
  async play() { this.paused = false; this.fire('play') }
  pause() { if (!this.paused) { this.paused = true; this.fire('pause') } }
  fire(name: string) { this.dispatchEvent(new Event(name)) }
  loaded(duration: number) { this.duration = duration; this.readyState = 4; this.fire('loadedmetadata') }
}

class FakeMetadata { constructor(public init: MediaMetadataInit) { Object.assign(this, init) } }

function makeSession(refuse: string[] = []) {
  const handlers = new Map<string, MediaSessionActionHandler | null>()
  const session = {
    metadata: null as unknown as { init: MediaMetadataInit } | null,
    playbackState: 'none',
    position: undefined as unknown,
    setActionHandler: vi.fn((a: string, h: MediaSessionActionHandler | null) => {
      if (refuse.includes(a)) throw new TypeError('unsupported')
      handlers.set(a, h)
    }),
    setPositionState: vi.fn((s?: unknown) => { session.position = s }),
  }
  const active = () => [...handlers].filter(([, h]) => h).map(([a]) => a).sort()
  const fire = (action: string, extra: object = {}) => handlers.get(action)!({ action, ...extra } as MediaSessionActionDetails)
  return { session, handlers, active, fire }
}

const ep = (id: string, kind: 'podcast' | 'music' = 'podcast') =>
  ({ id, title: `T-${id}`, artist: `A-${id}`, duration: 3600, thumbnailUrl: `https://img/${id}.jpg`, kind })
const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve() }

const memory = new Map<string, string>()
const fakeStorage = {
  getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => { memory.set(k, String(v)) },
  removeItem: (k: string) => { memory.delete(k) }, clear: () => memory.clear(),
}

let p: typeof import('./player')
let store: typeof import('./useMusicStore')['useMusicStore']
let ms: ReturnType<typeof makeSession>

async function setup(refuse: string[] = [], withSession = true) {
  vi.resetModules()
  vi.useFakeTimers()
  ranges.value = { ranges: true, size: 1e6 }
  ms = makeSession(refuse)
  vi.stubGlobal('Audio', FakeAudio)
  vi.stubGlobal('localStorage', fakeStorage)
  vi.stubGlobal('MediaMetadata', FakeMetadata)
  vi.stubGlobal('navigator', withSession ? { mediaSession: ms.session } : {})
  vi.stubGlobal('document', { hidden: false, querySelectorAll: () => [], addEventListener() {} })
  vi.stubGlobal('location', { href: 'http://localhost/' })
  memory.clear()
  p = await import('./player')
  store = (await import('./useMusicStore')).useMusicStore
  store.setState({ queue: [], index: -1, rate: 1, sleep: null, resumeAt: 0, streamRanges: null })
}
beforeEach(() => setup())
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

async function start(tracks: ReturnType<typeof ep>[], at = 0) {
  p.playTracks(tracks, at)
  await flush()
  const a = FakeAudio.last
  a.loaded(3600)
  await flush()
  return a
}
const meta = () => ms.session.metadata?.init

describe('plannedActions', () => {
  it('offers nothing with nothing loaded', () => expect(plannedActions(null, true).size).toBe(0))
  it('podcast: no seeking while ranges are unknown or unsupported', () => {
    expect([...plannedActions(ep('a'), null)].sort()).toEqual(['pause', 'play'])
    expect([...plannedActions(ep('a'), false)].sort()).toEqual(['pause', 'play'])
  })
})

describe('metadata', () => {
  it('music: title, artist, artwork', async () => {
    await start([ep('s', 'music')])
    expect(meta()).toEqual({ title: 'T-s', artist: 'A-s', artwork: [{ src: 'https://img/s.jpg', sizes: '544x544' }] })
  })
  it('podcast: episode title, show name, show artwork; none invented', async () => {
    await start([ep('e')])
    expect(meta()).toEqual({ title: 'T-e', artist: 'A-e', artwork: [{ src: 'https://img/e.jpg', sizes: '544x544' }] })
    expect(meta()).not.toHaveProperty('album')
  })
  it('empty artwork when there is no image', async () => {
    await start([{ ...ep('e'), thumbnailUrl: '' }])
    expect(meta()!.artwork).toEqual([])
  })
  it('music -> podcast -> music replaces metadata and actions each time', async () => {
    await start([ep('s', 'music'), ep('e'), ep('t', 'music')])
    expect(meta()!.title).toBe('T-s')
    expect(ms.active()).toEqual(['nexttrack', 'pause', 'play', 'previoustrack', 'seekto'])
    await p.next(false); await flush(); FakeAudio.last.loaded(3600); await flush()
    expect(meta()!.title).toBe('T-e')
    expect(ms.active()).toEqual(['pause', 'play', 'seekbackward', 'seekforward', 'seekto']) // ranges probed true
    await p.next(false); await flush(); FakeAudio.last.loaded(3600); await flush()
    expect(meta()!.title).toBe('T-t')
    expect(ms.active()).toEqual(['nexttrack', 'pause', 'play', 'previoustrack', 'seekto'])
  })
})

describe('actions', () => {
  it('podcast seekbackward/seekforward move 15 s back and 30 s forward', async () => {
    const a = await start([ep('e')])
    a.currentTime = 100
    ms.fire('seekforward'); expect(a.currentTime).toBe(130)
    ms.fire('seekbackward'); expect(a.currentTime).toBe(115)
    ms.fire('seekto', { seekTime: 500 }); expect(a.currentTime).toBe(500)
  })
  it('podcast does not advertise previous/next', async () => {
    await start([ep('e'), ep('f')])
    expect(ms.handlers.get('nexttrack')).toBeNull()
    expect(ms.handlers.get('previoustrack')).toBeNull()
  })
  it('music keeps seekto and next/previous, with no +-skip', async () => {
    const a = await start([ep('s', 'music'), ep('t', 'music')])
    expect(ms.handlers.get('seekforward')).toBeNull()
    expect(ms.handlers.get('seekbackward')).toBeNull()
    ms.fire('seekto', { seekTime: 42 }); expect(a.currentTime).toBe(42)
    ms.fire('nexttrack'); await flush()
    expect(store.getState().index).toBe(1)
    expect(meta()!.title).toBe('T-t')
  })
  it('play and pause act on the audio element', async () => {
    const a = await start([ep('e')])
    ms.fire('pause'); expect(a.paused).toBe(true)
    ms.fire('play'); await flush(); expect(a.paused).toBe(false)
  })
  it('unsupported actions the browser refuses do not break registration', async () => {
    await setup(['seekforward', 'seekbackward'])
    await start([ep('e')])
    expect(ms.active()).toEqual(['pause', 'play', 'seekto'])
  })
})

describe('streamRanges', () => {
  // These episodes are streamed: nothing is saved on the phone
  const savedSongFile = async () => (await import('../offline/files')).savedSongFile as unknown as ReturnType<typeof vi.fn>
  beforeEach(async () => { (await savedSongFile()).mockImplementation(async () => null) })
  afterEach(async () => { (await savedSongFile()).mockImplementation(async () => ({ url: 'blob:saved', duration: 3600 })) })

  it('podcast seeking is not offered when the server ignores ranges', async () => {
    ranges.value = { ranges: false, size: 0 }
    await start([ep('e')])
    expect(store.getState().streamRanges).toBe(false)
    expect(ms.active()).toEqual(['pause', 'play'])
  })
  it('not offered while the probe has not answered, nor when it fails', async () => {
    ranges.value = null
    await start([ep('e')])
    expect(store.getState().streamRanges).toBeNull()
    expect(ms.active()).toEqual(['pause', 'play'])
  })
  it('offered once the probe confirms ranges', async () => {
    await start([ep('e')])
    expect(store.getState().streamRanges).toBe(true)
    expect(ms.active()).toContain('seekforward')
  })
  it('music is not affected by streamRanges', async () => {
    ranges.value = { ranges: false, size: 0 }
    await start([ep('s', 'music')])
    expect(ms.active()).toContain('seekto')
  })
})

describe('state consistency', () => {
  it('clearQueue removes metadata, handlers, position and state', async () => {
    await start([ep('e')])
    p.clearQueue()
    expect(ms.session.metadata).toBeNull()
    expect(ms.active()).toEqual([])
    expect(ms.session.position).toBeUndefined()
    expect(ms.session.playbackState).toBe('none')
  })
  it('stale podcast metadata is gone after clearing then playing music', async () => {
    await start([ep('e')])
    p.clearQueue()
    await start([ep('s', 'music')])
    expect(meta()!.title).toBe('T-s')
    expect(ms.active()).toContain('nexttrack')
  })
  it('end of queue keeps the stopped item and its controls (play restarts it)', async () => {
    const a = await start([ep('e')])
    await p.next(true)
    expect(a.paused).toBe(true)
    expect(meta()!.title).toBe('T-e')
    expect(ms.handlers.get('play')).toBeTruthy()
  })
  it('sleep timer stop leaves metadata and controls intact', async () => {
    const a = await start([ep('e'), ep('f')])
    p.sleepAtEndOfTrack()
    await p.next(true); await flush()
    expect(a.paused).toBe(true)
    expect(meta()!.title).toBe('T-f') // next item ready but paused
    expect(ms.handlers.get('play')).toBeTruthy()
  })
  it('resuming a podcast from saved progress still publishes its metadata and seek actions', async () => {
    memory.set('chrupipe-episode-progress', JSON.stringify({ e: { position: 600, duration: 3600, updatedAt: Date.now() } }))
    await start([ep('e')])
    expect(meta()!.title).toBe('T-e')
    expect(ms.active()).toContain('seekto')
  })
  it('replaying the same item does not stack handlers (one handler per action)', async () => {
    await start([ep('e')])
    const before = ms.session.setActionHandler.mock.calls.length
    FakeAudio.last.fire('play')
    const per = ms.session.setActionHandler.mock.calls.length - before
    expect(per).toBe(7) // one replace per action, never more
    expect(ms.active()).toEqual(['pause', 'play', 'seekbackward', 'seekforward', 'seekto'])
  })
})

describe('no Media Session support', () => {
  it('playback works and nothing throws', async () => {
    await setup([], false)
    const a = await start([ep('e')])
    expect(a.paused).toBe(false)
    p.clearQueue()
    expect(store.getState().queue).toEqual([])
  })
})
