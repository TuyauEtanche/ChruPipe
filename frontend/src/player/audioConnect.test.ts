/** When this device reports its sound, what it does when asked, and how it mends a dead connection (#162) */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({ audio: vi.fn() }))
const player = vi.hoisted(() => ({
  now: null as null | Record<string, unknown>,
  event: (_name: string) => {},
  play: vi.fn(async () => {}),
  pause: vi.fn(),
  seek: vi.fn(),
}))
vi.mock('../api/client', () => ({ connectApi: api }))
vi.mock('./player', () => ({
  nowPlayingHere: () => player.now,
  onPlayerEvent: (listener: (name: string) => void) => { player.event = listener; return () => {} },
  playFromAnotherDevice: player.play,
  pauseFromAnotherDevice: player.pause,
  seek: player.seek,
}))

const ok = { connected: true, commands: [] as unknown[] }
const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve() }
const pass = async (ms: number) => { await vi.advanceTimersByTimeAsync(ms) }
const song = (over: Record<string, unknown> = {}) => ({
  track: { id: 's1', title: 'A song', artist: 'Someone', thumbnailUrl: '', duration: 200, kind: 'music' },
  position: 10, duration: 200, playing: true, rate: 1, blocked: false, ...over,
})

let registry: typeof import('../connect/registry')
let connect: typeof import('../connect/useConnectStore')['useConnectStore']
let stop: () => void
let reconnect: ReturnType<typeof vi.fn>
let visibility: string
const page = new EventTarget()

/** What the reports carried */
const sent = () => api.audio.mock.calls.map(([, audio, done]) => ({ playing: audio?.playing ?? null, done }))
const snapshot = () => registry.publishSnapshot({ devices: [], activeDeviceId: null, state: null, serverTime: 0 })
const visible = (state: 'visible' | 'hidden') => { visibility = state; page.dispatchEvent(new Event('visibilitychange')) }

beforeEach(async () => {
  vi.resetModules()
  vi.useFakeTimers()
  visibility = 'visible'
  vi.stubGlobal('document', Object.defineProperty(page, 'visibilityState', { get: () => visibility, configurable: true }))
  vi.stubGlobal('window', new EventTarget())
  vi.stubGlobal('localStorage', { getItem: () => null, setItem() {}, removeItem() {} })
  player.now = null
  player.play.mockClear(); player.pause.mockClear(); player.seek.mockClear()
  // Each answer is followed by the snapshot the server sends
  api.audio.mockReset().mockImplementation(async () => { snapshot(); return ok })
  registry = await import('../connect/registry')
  connect = (await import('../connect/useConnectStore')).useConnectStore
  connect.setState({ enabled: true, deviceId: 'me-000000' })
  reconnect = vi.fn()
  registry.onReconnectRequest(reconnect)
  stop = (await import('./audioConnect')).startAudioConnect()
})

afterEach(() => { stop(); vi.useRealTimers(); vi.unstubAllGlobals() })

const start = async (over: Record<string, unknown> = {}) => {
  player.now = song(over)
  player.event('play')
  await pass(300)
}

describe('reports', () => {
  it('says nothing before anything has played, or with remote playback off', async () => {
    player.event('pause')
    registry.publishStreamOpen()
    await pass(20_000)
    expect(api.audio).not.toHaveBeenCalled()
    connect.setState({ enabled: false })
    await start()
    expect(api.audio).not.toHaveBeenCalled()
  })

  it('sends a play, then one every 5 seconds, and says when the queue is cleared', async () => {
    await start()
    expect(api.audio.mock.calls[0][1]).toEqual({
      item: { kind: 'song', id: 's1', title: 'A song', artist: 'Someone', thumbnailUrl: '', duration: 200 },
      position: 10, playing: true, speed: 1, blocked: false,
    })
    await pass(10_000)
    expect(api.audio).toHaveBeenCalledTimes(3)
    player.now = null
    player.event('pause')
    await pass(20_000)
    expect(sent().slice(-1)[0]).toEqual({ playing: null, done: 0 })
    expect(api.audio).toHaveBeenCalledTimes(4)
  })

  it('keeps reporting from time updates alone, as a locked phone needs', async () => {
    await start()
    vi.setSystemTime(Date.now() + 5000) // no timer has run
    player.event('timeupdate')
    await flush()
    expect(api.audio).toHaveBeenCalledTimes(2)
  })

  it('lets time updates through when a waiting report was left behind by stopped timers', async () => {
    await start()
    player.event('seeked')
    await flush()
    player.event('seeked') // within 300 ms of the last one: waits on a timer
    vi.setSystemTime(Date.now() + 5000)
    player.event('timeupdate')
    await flush()
    expect(api.audio).toHaveBeenCalledTimes(3)
  })

  it('takes back the song a reloaded page left on the server', async () => {
    const mine = { id: 'me-000000', name: 'Phone', kind: 'phone' as const, isActive: false, audio: { playing: true } as never }
    registry.publishSnapshot({ devices: [mine], activeDeviceId: null, state: null, serverTime: 0 })
    await pass(1000)
    expect(sent()).toEqual([{ playing: null, done: 0 }])
  })

  it('has one report out at a time, and then sends only the newest state', async () => {
    let answer!: (value: typeof ok) => void
    api.audio.mockImplementationOnce(() => new Promise(resolve => { answer = resolve }))
    await start()
    for (const playing of [false, true, false]) {
      player.now = song({ playing })
      player.event('pause')
      await pass(400)
    }
    expect(api.audio).toHaveBeenCalledTimes(1)
    answer(ok)
    await pass(1000)
    expect(sent()).toEqual([{ playing: true, done: 0 }, { playing: false, done: 0 }])
  })

  it('sends a failed "paused" again', async () => {
    await start()
    api.audio.mockRejectedValueOnce(new Error('offline'))
    player.now = song({ playing: false })
    player.event('pause')
    await pass(1000)
    registry.publishStreamOpen()
    await pass(1000)
    expect(sent().map(r => r.playing)).toEqual([true, false, false])
  })
})

describe('commands', () => {
  it('carries out one that comes both ways only once, and reports it done', async () => {
    await start()
    api.audio.mockImplementationOnce(async () => { snapshot(); return { connected: true, commands: [{ type: 'pause', n: 7 }] } })
    player.event('seeked')
    await pass(100)
    await pass(1000)
    registry.publishAudioCommands([{ type: 'pause', n: 7 }])
    await pass(1000)
    expect(player.pause).toHaveBeenCalledTimes(1)
    expect(sent().slice(-1)[0]!.done).toBe(7)
  })

  it('carries them out in the order of their numbers', async () => {
    await start()
    registry.publishAudioCommands([{ type: 'seek', position: 30, n: 9 }, { type: 'play', n: 8 }])
    expect(player.play.mock.invocationCallOrder[0]).toBeLessThan(player.seek.mock.invocationCallOrder[0])
    expect(player.seek).toHaveBeenCalledWith(30)
  })

  it('reports a refused Play as blocked', async () => {
    await start({ playing: false })
    player.play.mockImplementationOnce(async () => { player.now = song({ playing: false, blocked: true }) })
    registry.publishAudioCommands([{ type: 'play', n: 1 }])
    await pass(1000)
    expect(api.audio.mock.calls.slice(-1)[0][1]).toMatchObject({ playing: false, blocked: true })
  })

  it('starts nothing when nothing was heard since the page opened, and clears what the server holds', async () => {
    registry.publishAudioCommands([{ type: 'play', n: 1 }])
    await pass(1000)
    expect(player.play).not.toHaveBeenCalled()
    expect(sent()).toEqual([{ playing: null, done: 1 }])
  })
})

describe('mending the connection', () => {
  it('opens it again when the server says the device is away, at most every 30 s', async () => {
    api.audio.mockResolvedValue({ connected: false, commands: [] })
    await start()
    await pass(25_000)
    expect(reconnect).toHaveBeenCalledTimes(1)
    await pass(10_000)
    expect(reconnect).toHaveBeenCalledTimes(2)
  })

  it('opens it again when the server does not know the device', async () => {
    api.audio.mockRejectedValue({ response: { status: 404 } })
    await start()
    expect(reconnect).toHaveBeenCalledTimes(1)
  })

  it('opens it again when no snapshot follows an answer, and not when one does', async () => {
    await start()
    await pass(12_000)
    expect(reconnect).not.toHaveBeenCalled()
    api.audio.mockResolvedValue(ok) // the stream looks open and is dead
    await pass(11_000)
    expect(reconnect).toHaveBeenCalledTimes(1)
  })

  it('tests it on coming back after 20 s, even with nothing playing, and may reopen right away', async () => {
    visible('hidden')
    await pass(5000)
    visible('visible')
    await pass(1000)
    expect(api.audio).not.toHaveBeenCalled()
    api.audio.mockResolvedValue({ connected: false, commands: [] })
    for (const _ of [1, 2]) {
      visible('hidden')
      await pass(21_000)
      visible('visible')
      await pass(1000)
    }
    expect(sent().map(r => r.playing)).toEqual([null, null])
    expect(reconnect).toHaveBeenCalledTimes(2) // 22 s apart: under the 30 s limit
  })
})

describe('saying that playing was started here (#162)', () => {
  const starts = () => api.audio.mock.calls.map(call => call[3] === true)

  it('says it for a start, not for the reports after it', async () => {
    await start()
    await pass(10_000)
    expect(starts()).toEqual([true, false, false])
    player.now = song({ playing: false })
    player.event('pause')
    await pass(300)
    await start()
    expect(starts().slice(-1)).toEqual([true])
  })

  it('does not say it for the next song of a queue, or when the connection comes back', async () => {
    await start()
    player.now = song({ playing: false, position: 199.5 })
    player.event('ended')
    await pass(300)
    await start({ track: { id: 's2', title: 'Next', artist: 'Someone', thumbnailUrl: '', duration: 200, kind: 'music' } })
    registry.publishStreamOpen()
    await pass(300)
    expect(starts().filter(Boolean)).toHaveLength(1)
  })

  it('keeps saying it until a report was answered', async () => {
    api.audio.mockReset().mockRejectedValueOnce(new Error('offline')).mockImplementation(async () => { snapshot(); return ok })
    await start()
    registry.publishStreamOpen()
    await pass(300)
    registry.publishStreamOpen()
    await pass(300)
    expect(starts()).toEqual([true, true, false])
  })
})
