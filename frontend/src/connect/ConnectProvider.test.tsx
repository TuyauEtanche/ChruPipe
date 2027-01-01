// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import ConnectProvider from './ConnectProvider'
import { libraryNotices } from './libraryNotices'
import { onPartyEvent, onSnapshot } from './registry'
import { useConnectStore } from './useConnectStore'

vi.mock('./useDeviceActivity', () => ({ useDeviceActivity: () => {} }))
vi.mock('./syncedValues', () => ({ syncedValues: { noticed: vi.fn() } }))

class FakeEventSource {
  static CLOSED = 2
  static last: FakeEventSource
  readyState = 0
  onopen?: () => void
  onerror?: () => void
  listeners: Record<string, (event: { data: string }) => void> = {}
  constructor(public url: string) { FakeEventSource.last = this }
  addEventListener(type: string, listener: (event: { data: string }) => void) { this.listeners[type] = listener }
  close() {}
  emit(type: string, data: unknown) { this.listeners[type]({ data: JSON.stringify(data) }) }
}

let root: Root

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

beforeEach(() => {
  vi.stubGlobal('EventSource', FakeEventSource)
  root = createRoot(document.createElement('div'))
})

afterEach(() => {
  act(() => root.unmount())
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const library = { start: 1, topics: {} }
const snapshot = { devices: [], activeDeviceId: null, state: null, serverTime: 1, queue: [], library }

describe('ConnectProvider with remote playback off', () => {
  it('stays connected, hidden, for the queue and library only', () => {
    useConnectStore.setState({ enabled: false, connected: false })
    const noticed = vi.spyOn(libraryNotices, 'noticed')
    const published = vi.fn()
    const undo = onSnapshot(published)
    const player = vi.fn()
    useConnectStore.getState().setPlayer(player)
    const applySnapshot = vi.spyOn(useConnectStore.getState(), 'applySnapshot')
    act(() => root.render(<ConnectProvider />))

    const source = FakeEventSource.last
    expect(source.url).toContain('playback=off')
    act(() => {
      source.onopen?.()
      source.emit('snapshot', snapshot)
      source.emit('command', { type: 'pause' })
    })
    expect(noticed).toHaveBeenCalledWith(library)
    expect(published).toHaveBeenCalled()
    expect(player).not.toHaveBeenCalled()
    expect(applySnapshot).not.toHaveBeenCalled()
    expect(useConnectStore.getState().connected).toBe(false)
    undo()
    useConnectStore.getState().setPlayer(null)
  })

  it('connects without the parameter when it is on', () => {
    useConnectStore.setState({ enabled: true })
    act(() => root.render(<ConnectProvider />))
    expect(FakeEventSource.last.url).not.toContain('playback=')
  })
})

describe('ConnectProvider says when the devices are known (#162)', () => {
  const known = () => useConnectStore.getState().devicesKnown

  beforeEach(() => {
    vi.useFakeTimers()
    useConnectStore.setState({ enabled: true, devicesKnown: false })
  })
  afterEach(() => { vi.useRealTimers() })

  it('with the first snapshot', () => {
    act(() => root.render(<ConnectProvider />))
    expect(known()).toBe(false)
    act(() => FakeEventSource.last.emit('snapshot', snapshot))
    expect(known()).toBe(true)
  })

  it('at once when the connection fails', () => {
    act(() => root.render(<ConnectProvider />))
    act(() => FakeEventSource.last.onerror?.())
    expect(known()).toBe(true)
  })

  it('after 1.5 seconds with no answer', () => {
    act(() => root.render(<ConnectProvider />))
    act(() => { vi.advanceTimersByTime(1499) })
    expect(known()).toBe(false)
    act(() => { vi.advanceTimersByTime(1) })
    expect(known()).toBe(true)
  })

  it('at once with remote playback off', () => {
    useConnectStore.setState({ enabled: false })
    act(() => root.render(<ConnectProvider />))
    expect(known()).toBe(true)
  })

  it('at once with no live events', () => {
    vi.stubGlobal('EventSource', undefined)
    act(() => root.render(<ConnectProvider />))
    expect(known()).toBe(true)
  })
})

describe('watch party events', () => {
  it.each([true, false])('are passed on with remote playback on or off (%s)', enabled => {
    useConnectStore.setState({ enabled })
    const heard = vi.fn()
    const undo = onPartyEvent(heard)
    act(() => root.render(<ConnectProvider />))
    act(() => FakeEventSource.last.emit('party', { open: [], mine: null }))
    expect(heard).toHaveBeenCalledWith({ open: [], mine: null })
    undo()
  })
})
