// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { connectApi } from '../api/client'
import { usePlayerBridge } from './usePlayerBridge'
import { useConnectStore } from './useConnectStore'
import type { ConnectCommand, ConnectVideo } from './types'

/** Only what the bridge uses of a media element */
class FakeMedia extends EventTarget {
  paused = true
  ended = false
  muted = false
  isConnected = true
  volume = 1
  currentTime = 0
  playbackRate = 1
  /** What each play() call does, in order; then it succeeds */
  refusals: string[] = []
  play = vi.fn(async () => {
    const name = this.refusals.shift()
    if (name) throw Object.assign(new Error(name), { name })
    this.paused = false
  })
  pause = vi.fn(() => { this.paused = true })
  emit(type: string) { this.dispatchEvent(new Event(type)) }
}

const video: ConnectVideo = { videoId: 'abc', title: 'A video', duration: 600 }

type Props = {
  key_?: string
  video?: ConnectVideo | null
  captions?: { on: boolean; set: (on: boolean) => void } | null
  reload?: (position: number, play: boolean) => void
  streamAgeMs?: () => number
}

let media: FakeMedia
let ref: { current: HTMLMediaElement | null }
let bridge: ReturnType<typeof usePlayerBridge>
let root: Root
let mounted = false

function Harness({ key_ = 'one', video: v = video, captions = null, reload, streamAgeMs }: Props) {
  bridge = usePlayerBridge({ videoRef: ref, videoElementKey: key_, video: v, captions, reload, streamAgeMs })
  return null
}

const render = (props: Props = {}) => { act(() => root.render(<Harness {...props} />)); mounted = true }
const unmount = () => { if (mounted) act(() => root.unmount()); mounted = false }
const reports = () => vi.mocked(connectApi.report)
const lastReport = () => reports().mock.calls[reports().mock.calls.length - 1]
/** Forget what mounting itself reported */
const settle = () => reports().mockClear()
const send = (command: ConnectCommand) => {
  let handled = false
  act(() => { handled = useConnectStore.getState().player!(command) })
  return handled
}
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

beforeEach(() => {
  vi.useFakeTimers()
  media = new FakeMedia()
  ref = { current: media as unknown as HTMLMediaElement }
  vi.spyOn(connectApi, 'report').mockResolvedValue({} as never)
  useConnectStore.setState({ enabled: true, deviceId: 'device-0001', player: null, pendingLoad: null, needsTapForSound: false })
  root = createRoot(document.createElement('div'))
})

afterEach(() => {
  unmount()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('what the bridge reports', () => {
  it('describes what is on the page', () => {
    media.currentTime = 12
    media.volume = 0.5
    render({ captions: { on: true, set: () => {} } })
    expect(lastReport()).toEqual(['device-0001', {
      video, position: 12, playing: false, volume: 0.5, muted: false, captions: true, blocked: false, speed: 1,
    }, false])
  })

  it('reports the speed it plays at', () => {
    render()
    settle()
    media.playbackRate = 2
    media.emit('ratechange')
    expect(lastReport()[1].speed).toBe(2)
  })

  it('takes over on play, and only then', () => {
    render()
    settle()
    media.paused = false
    media.emit('play')
    expect(lastReport()[2]).toBe(true)
    for (const type of ['pause', 'seeked', 'ended', 'ratechange']) {
      settle()
      media.emit(type)
      expect(reports()).toHaveBeenCalledTimes(1)
      expect(lastReport()[2]).toBe(false)
    }
  })

  it('reports every 5 s, only while playing', async () => {
    render()
    settle()
    await advance(15_000)
    expect(reports()).not.toHaveBeenCalled()
    media.paused = false
    await advance(10_000)
    expect(reports().mock.calls.map(c => c[2])).toEqual([false, false])
  })

  it('groups volume changes', async () => {
    render()
    settle()
    media.emit('volumechange')
    await advance(200)
    media.emit('volumechange')
    await advance(299)
    expect(reports()).not.toHaveBeenCalled()
    await advance(1)
    expect(reports()).toHaveBeenCalledTimes(1)
  })

  it('takes over when already playing as it mounts', () => {
    media.paused = false
    render()
    expect(reports().mock.calls.map(c => c[2])).toContain(true)
  })

  it.each([
    ['remote playback is off', () => useConnectStore.setState({ enabled: false }), {}],
    ['there is no element', () => { ref.current = null }, {}],
    ['the video is not known yet', () => {}, { video: null }],
  ] as const)('reports nothing when %s', async (_name, setUp, props) => {
    setUp()
    render(props)
    media.paused = false
    media.emit('play')
    media.emit('pause')
    await advance(10_000)
    expect(reports()).not.toHaveBeenCalled()
  })

  it('throws nothing when a report fails', async () => {
    reports().mockRejectedValue(new Error('offline'))
    render()
    media.emit('pause')
    await advance(0)
    expect(reports()).toHaveBeenCalled()
  })
})

describe('commands from other devices', () => {
  it('plays, pauses and stops', async () => {
    render()
    expect(send({ type: 'play' })).toBe(true)
    expect(media.play).toHaveBeenCalledTimes(1)
    send({ type: 'pause' })
    expect(media.paused).toBe(true)
    await advance(0)
    send({ type: 'play' })
    send({ type: 'stop' })
    expect(media.pause).toHaveBeenCalledTimes(2)
  })

  it('seeks and skips, never before the start', () => {
    render()
    send({ type: 'seek', position: 100 })
    expect(media.currentTime).toBe(100)
    send({ type: 'skip', delta: -10 })
    expect(media.currentTime).toBe(90)
    send({ type: 'skip', delta: -500 })
    expect(media.currentTime).toBe(0)
    send({ type: 'seek', position: -5 })
    expect(media.currentTime).toBe(0)
  })

  it('sets the volume between 0 and 1 and unmutes', () => {
    render()
    media.muted = true
    send({ type: 'volume', volume: 4 })
    expect(media.volume).toBe(1)
    expect(media.muted).toBe(false)
    send({ type: 'volume', volume: -1 })
    expect(media.volume).toBe(0)
  })

  it("doesn't report or undo a mute the app made itself", async () => {
    render()
    const { silence } = await import('../utils/leader')
    silence(media as unknown as HTMLMediaElement)
    settle()
    act(() => media.emit('pause'))
    expect(lastReport()[1]).toMatchObject({ muted: false })
    send({ type: 'volume', volume: 0.4 })
    expect(media.muted).toBe(true)
  })

  it('stays muted while a tap is still needed', () => {
    render()
    media.muted = true
    useConnectStore.setState({ needsTapForSound: true })
    send({ type: 'volume', volume: 0.3 })
    expect(media.volume).toBe(0.3)
    expect(media.muted).toBe(true)
  })

  it('turns captions on', () => {
    const set = vi.fn()
    render({ captions: { on: false, set } })
    send({ type: 'captions', captions: true })
    expect(set).toHaveBeenCalledWith(true)
  })

  it('claims commands even without an element, but not a load', () => {
    render()
    ref.current = null
    expect(send({ type: 'play' })).toBe(true)
    expect(send({ type: 'load', video })).toBe(false)
  })
})

describe('a load on the open page', () => {
  it('leaves another video to the app, touching nothing', () => {
    render()
    expect(send({ type: 'load', video: { videoId: 'other' }, position: 30 })).toBe(false)
    expect(media.currentTime).toBe(0)
    expect(media.play).not.toHaveBeenCalled()
  })

  it('seeks the same video and plays', () => {
    render()
    expect(send({ type: 'load', video, position: 30 })).toBe(true)
    expect(media.currentTime).toBe(30)
    expect(media.play).toHaveBeenCalled()
  })

  it('stays paused when asked to', () => {
    render()
    media.paused = false
    send({ type: 'load', video, position: 30, play: false })
    expect(media.currentTime).toBe(30)
    expect(media.play).not.toHaveBeenCalled()
    expect(media.pause).toHaveBeenCalled()
  })

  it('rebuilds the player when its links are over 10 minutes old', () => {
    const reload = vi.fn()
    render({ reload, streamAgeMs: () => 10 * 60_000 + 1 })
    expect(send({ type: 'load', video, position: 30 })).toBe(true)
    expect(reload).toHaveBeenCalledWith(30, true)
    expect(media.currentTime).toBe(0)
  })
})

describe('a video that does not move after a play command', () => {
  it('is rebuilt after 8 s, and not again within a minute', async () => {
    const reload = vi.fn()
    render({ reload })
    media.currentTime = 20
    send({ type: 'play' })
    await advance(7_999)
    expect(reload).not.toHaveBeenCalled()
    await advance(1)
    expect(reload.mock.calls).toEqual([[20, true]])
    send({ type: 'play' })
    await advance(8_000)
    expect(reload).toHaveBeenCalledTimes(1)
    await advance(60_000)
    send({ type: 'play' })
    await advance(8_000)
    expect(reload).toHaveBeenCalledTimes(2)
  })

  it('is left alone when it moved', async () => {
    const reload = vi.fn()
    render({ reload })
    send({ type: 'play' })
    media.currentTime = 5
    await advance(8_000)
    expect(reload).not.toHaveBeenCalled()
  })

  it('does nothing when the page cannot rebuild', async () => {
    render()
    send({ type: 'play' })
    await advance(8_000)
    expect(media.currentTime).toBe(0)
  })
})

describe('refused sound', () => {
  it('starts muted and asks for a tap', async () => {
    render()
    media.refusals = ['NotAllowedError']
    send({ type: 'play' })
    await advance(0)
    expect(media.muted).toBe(true)
    expect(media.paused).toBe(false)
    expect(useConnectStore.getState().needsTapForSound).toBe(true)
  })

  it('reports blocked when refused muted too', async () => {
    render()
    media.refusals = ['NotAllowedError', 'NotAllowedError']
    send({ type: 'play' })
    await advance(0)
    expect(lastReport()[1].blocked).toBe(true)
    expect(lastReport()[2]).toBe(true)
    expect(useConnectStore.getState().needsTapForSound).toBe(false)
  })

  it('ignores other failures', async () => {
    render()
    media.refusals = ['AbortError']
    send({ type: 'play' })
    await advance(0)
    expect(media.muted).toBe(false)
  })

  it('drops the tap request once unmuted', () => {
    render()
    useConnectStore.setState({ needsTapForSound: true })
    media.emit('volumechange')
    expect(useConnectStore.getState().needsTapForSound).toBe(false)
  })
})

describe('applyPendingLoad', () => {
  const pending = (videoId: string, position: number | null, play: boolean) =>
    useConnectStore.setState({ pendingLoad: { videoId, position, play } })

  it('goes to the position and plays, then forgets the load', () => {
    render()
    pending('abc', 40, true)
    act(() => bridge.applyPendingLoad())
    expect(media.currentTime).toBe(40)
    expect(media.play).toHaveBeenCalled()
    expect(useConnectStore.getState().pendingLoad).toBeNull()
  })

  it('keeps the current position when it has none, and can stay paused', () => {
    render()
    media.paused = false
    media.currentTime = 7
    pending('abc', null, false)
    act(() => bridge.applyPendingLoad())
    expect(media.currentTime).toBe(7)
    expect(media.play).not.toHaveBeenCalled()
    expect(media.pause).toHaveBeenCalled()
  })

  it("leaves another video's load waiting", () => {
    render()
    pending('other', 40, true)
    act(() => bridge.applyPendingLoad())
    expect(media.currentTime).toBe(0)
    expect(useConnectStore.getState().pendingLoad?.videoId).toBe('other')
  })
})

describe('the element being replaced or going away', () => {
  it('listens to the new element only', () => {
    render()
    const old = media
    media = new FakeMedia()
    ref.current = media as unknown as HTMLMediaElement
    render({ key_: 'two' })
    settle()
    old.emit('pause')
    expect(reports()).not.toHaveBeenCalled()
    media.emit('pause')
    expect(reports()).toHaveBeenCalledTimes(1)
  })

  it('removes everything when unmounted', async () => {
    const reload = vi.fn()
    render({ reload })
    send({ type: 'play' })
    unmount()
    settle()
    media.emit('pause')
    await advance(20_000)
    // Only that the page closed
    expect(reports().mock.calls.map(call => [call[1].video, call[2]])).toEqual([[null, false]])
    expect(reload).not.toHaveBeenCalled()
    expect(useConnectStore.getState().player).toBeNull()
  })

  it("leaves a handler that replaced its own", () => {
    render()
    const other = () => true
    useConnectStore.getState().setPlayer(other)
    unmount()
    expect(useConnectStore.getState().player).toBe(other)
  })
})
