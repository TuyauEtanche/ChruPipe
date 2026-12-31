/**
 * Starting a list while something else is playing. The element keeps playing
 * the last track until the new one's link has been looked up, and its events
 * must not be taken for the new track's. Driven through a fake <audio>.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MusicTrack } from '../types'

/** Lookups wait here until answer() */
let waiting: { id: string; answer: () => void }[] = []
const lookups: string[] = []
vi.mock('../api/client', () => ({
  extractorApi: {
    getStreamById: vi.fn((id: string) => new Promise(resolve => {
      lookups.push(id)
      waiting.push({ id, answer: () => resolve({ duration: id === 'long' ? 3600 : 180, audioStreams: [{ url: `https://x/${id}`, mimeType: 'audio/mp4', bitrate: 1 }] }) })
    })),
  },
  musicApi: { radio: vi.fn(async () => []) },
}))
vi.mock('../api/sponsorblock', () => ({ fetchSponsorSegments: vi.fn(async () => []) }))
vi.mock('../offline/files', () => ({ savedSegments: vi.fn(async () => undefined), savedSongFile: vi.fn(async () => null) }))
vi.mock('../utils/playback', () => ({
  pickAudioStream: (s: { audioStreams: { url: string }[] }) => s.audioStreams[0], proxyMediaUrl: (u: string) => u,
}))

class FakeAudio extends EventTarget {
  static last: FakeAudio
  src = ''
  currentTime = 0
  duration = NaN
  paused = true
  seeking = false
  readyState = 4
  volume = 1
  preload = ''
  playbackRate = 1
  defaultPlaybackRate = 1
  error = null
  networkState = 0
  buffered = { length: 0, end: () => 0 }
  constructor() { super(); FakeAudio.last = this }
  setAttribute() {}
  removeAttribute() { this.src = '' }
  load() {}
  async play() { this.paused = false; this.fire('play') }
  pause() { if (!this.paused) { this.paused = true; this.fire('pause') } }
  fire(name: string) { this.dispatchEvent(new Event(name)) }
}

const track = (id: string, duration = 180, kind?: 'podcast'): MusicTrack => ({ id, title: id, artist: 'A', duration, thumbnailUrl: '', kind })
const settle = async () => { for (let i = 0; i < 60; i++) await Promise.resolve() }
const answerAll = async () => { for (const w of waiting.splice(0)) w.answer(); await settle() }

let p: typeof import('./player')
let store: typeof import('./useMusicStore')['useMusicStore']
let fetches: { url: string; signal: AbortSignal }[]

beforeEach(async () => {
  vi.resetModules()
  vi.useFakeTimers()
  waiting = []
  lookups.length = 0
  fetches = []
  vi.stubGlobal('Audio', FakeAudio)
  vi.stubGlobal('localStorage', { getItem: () => null, setItem() {}, removeItem() {} })
  vi.stubGlobal('document', { hidden: false, querySelectorAll: () => [], addEventListener() {} })
  vi.stubGlobal('location', { href: 'http://localhost/' })
  // Downloads never finish, unless they are stopped
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => new Promise((_, reject) => {
    const signal = init.signal!
    fetches.push({ url, signal })
    const stop = () => reject(new DOMException('aborted', 'AbortError'))
    if (signal.aborted) stop()
    else signal.addEventListener('abort', stop)
  }))
  p = await import('./player')
  store = (await import('./useMusicStore')).useMusicStore
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

/** Something longer than the songs is playing, `at` seconds in */
async function playingLong(at: number, kind?: 'podcast') {
  p.playTracks([track('long', 3600, kind)])
  await settle()
  await answerAll()
  const a = FakeAudio.last
  a.duration = 3600
  a.currentTime = at
  a.fire('playing')
  a.fire('timeupdate')
  return a
}
const songs = ['s0', 's1', 's2', 's3', 's4'].map(id => track(id))

describe('starting a list while something longer plays', () => {
  for (const kind of [undefined, 'podcast'] as const) {
    it(`does not run through the queue (${kind ?? 'song'} playing)`, async () => {
      const a = await playingLong(1500, kind)
      lookups.length = 0
      p.playTracks(songs)
      for (let i = 0; i < 10; i++) {
        await settle()
        vi.advanceTimersByTime(300)
        a.fire('timeupdate')
      }
      expect(store.getState().index).toBe(0)
      expect(new Set(lookups)).toEqual(new Set(['s0']))
      // Nor is the last track's time shown or kept as the new song's
      expect(store.getState().position).toBe(0)
      expect(store.getState().resumeAt).toBe(0)

      await answerAll()
      expect(a.src).toBe('https://x/s0')
      expect(store.getState()).toMatchObject({ index: 0, playing: true })
    })
  }

  it('the last track ending or breaking meanwhile changes nothing', async () => {
    const a = await playingLong(1500)
    p.playTracks(songs)
    await settle()
    a.fire('ended')
    a.fire('error')
    await settle()
    expect(store.getState().index).toBe(0)
    await answerAll()
    expect(a.src).toBe('https://x/s0')
    expect(store.getState()).toMatchObject({ index: 0, playing: true, error: null })
  })

  it('the new song still ends at its real length, once it is the one playing', async () => {
    const a = await playingLong(1500)
    p.playTracks(songs)
    await settle()
    await answerAll()
    a.duration = 360 // Safari reads the file as twice its length
    a.currentTime = 100
    vi.advanceTimersByTime(300)
    a.fire('timeupdate')
    expect(store.getState()).toMatchObject({ index: 0, position: 100 })
    a.currentTime = 180
    a.fire('timeupdate')
    await settle()
    expect(store.getState().index).toBe(1)
  })
})

describe('skipping quickly through songs', () => {
  it('stops the download of each song that was skipped', async () => {
    p.playTracks(songs)
    await settle()
    await answerAll()
    void p.next()
    await settle()
    await answerAll()
    void p.next()
    await settle()
    await answerAll()
    expect(fetches.map(f => [f.url, f.signal.aborted])).toEqual([
      ['https://x/s0', true], ['https://x/s1', true], ['https://x/s2', false],
    ])
  })

  it('a song that was skipped downloads again when it is played again', async () => {
    p.playTracks(songs)
    await settle()
    await answerAll()
    p.jumpTo(1)
    p.jumpTo(0)
    await settle()
    await answerAll()
    const s0 = fetches.filter(f => f.url === 'https://x/s0')
    expect(s0.map(f => f.signal.aborted)).toEqual([true, false])
    expect(FakeAudio.last.src).toBe('https://x/s0')
  })

  it('songs skipped before their lookup began are never looked up', async () => {
    p.playTracks(songs)
    p.jumpTo(1)
    p.jumpTo(2)
    await settle()
    expect(lookups).toEqual(['s2'])
  })
})

describe('Next tapped past the last song before it has loaded', () => {
  /** What the server will answer to the request for similar songs */
  let answerRadio: (tracks: MusicTrack[]) => void
  let radio: ReturnType<typeof vi.fn>
  beforeEach(async () => {
    radio = vi.mocked((await import('../api/client')).musicApi.radio) as never
    radio.mockReset()
    radio.mockImplementation(() => new Promise(resolve => { answerRadio = resolve }))
  })
  afterEach(() => { radio.mockReset(); radio.mockImplementation(async () => []) })

  /** The first song failed, so the list is one further along than the taps assume */
  async function tapPastTheEnd() {
    p.playTracks(songs, 1)
    await settle()
    await answerAll()
    for (let i = 0; i < 4; i++) void p.next()
    await settle()
  }

  it('waits for similar songs and plays on, instead of stopping at 0:00', async () => {
    await tapPastTheEnd()
    expect(store.getState()).toMatchObject({ index: 4, loading: true })
    await answerAll() // the last song has loaded: it asks for the same songs, once
    answerRadio([track('r0'), track('r1')])
    await settle()
    await answerAll()
    expect(radio).toHaveBeenCalledTimes(1)
    expect(store.getState()).toMatchObject({ index: 5, playing: true })
    expect(store.getState().queue).toHaveLength(7)
    expect(FakeAudio.last.src).toBe('https://x/r0')
  })

  it('more taps while waiting move on by one song', async () => {
    await tapPastTheEnd()
    void p.next()
    void p.next()
    answerRadio([track('r0'), track('r1')])
    await settle()
    expect(store.getState().index).toBe(5)
  })

  it('keeps the last song when nothing similar is found', async () => {
    await tapPastTheEnd()
    answerRadio([])
    await settle()
    await answerAll()
    expect(FakeAudio.last.src).toBe('https://x/s4')
    expect(store.getState()).toMatchObject({ index: 4, playing: true })
  })

  it('a paused last song stays paused when nothing similar is found', async () => {
    p.playTracks(songs, 4)
    await settle()
    await answerAll()
    answerRadio([])
    await settle()
    void p.toggle()
    void p.next()
    answerRadio([])
    await settle()
    expect(store.getState()).toMatchObject({ index: 4, playing: false, loading: false })
    expect(FakeAudio.last.paused).toBe(true)
  })

  it('a song removed while waiting changes nothing: it still moves on, with no spinner left', async () => {
    p.playTracks(songs, 4)
    await settle()
    await answerAll()
    answerRadio([])
    await settle()
    void p.next()
    p.removeFromQueue(0)
    answerRadio([track('r0')])
    await settle()
    await answerAll()
    FakeAudio.last.fire('playing')
    FakeAudio.last.currentTime += 0.2
    FakeAudio.last.fire('timeupdate')
    expect(store.getState()).toMatchObject({ index: 4, playing: true, loading: false })
    expect(FakeAudio.last.src).toBe('https://x/r0')
  })

  it('the spinner goes when the tap is overtaken by a list that plays', async () => {
    p.playTracks(songs, 4)
    await settle()
    await answerAll()
    answerRadio([])
    await settle()
    void p.next()
    const waitingRadio = answerRadio
    p.playTracks([track('n0'), track('n1')])
    await settle()
    await answerAll()
    waitingRadio([])
    await settle()
    expect(store.getState()).toMatchObject({ index: 0, playing: true, loading: false })
  })

  it('keeps the error of a last song that failed when nothing similar is found', async () => {
    p.playTracks(songs, 4)
    await settle()
    await answerAll()
    answerRadio([])
    await settle()
    store.setState({ error: "Couldn't play this song" })
    void p.next()
    answerRadio([])
    await settle()
    expect(store.getState()).toMatchObject({ index: 4, error: "Couldn't play this song", loading: false })
  })

  it('a list started while waiting is what plays', async () => {
    await tapPastTheEnd()
    p.playTracks([track('n0'), track('n1')])
    answerRadio([track('r0')])
    await settle()
    await answerAll()
    expect(store.getState().index).toBe(0)
    expect(FakeAudio.last.src).toBe('https://x/n0')
  })

  it('a pause while waiting holds', async () => {
    await tapPastTheEnd()
    void p.toggle()
    answerRadio([track('r0')])
    await settle()
    await answerAll()
    expect(store.getState()).toMatchObject({ index: 5, playing: false })
    expect(FakeAudio.last.paused).toBe(true)
  })

  it('with autoplay off it stops at once, asking for nothing', async () => {
    ;(await import('../store/useAppStore')).useAppStore.setState({ autoplay: false })
    await tapPastTheEnd()
    expect(radio).not.toHaveBeenCalled()
    expect(store.getState()).toMatchObject({ index: 4, playing: false })
  })
})
