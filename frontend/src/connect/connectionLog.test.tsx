// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import ConnectProvider from './ConnectProvider'
import { setConnectionLogger } from './connectionLog'
import { useConnectStore } from './useConnectStore'
import { syncedValues } from './syncedValues'

vi.mock('./useDeviceActivity', () => ({ useDeviceActivity: () => {} }))

class FakeEventSource {
  static CLOSED = 2
  static last: FakeEventSource
  readyState = 0
  onopen?: () => void
  onerror?: () => void
  listeners: Record<string, (event: { data: string }) => void> = {}
  constructor() { FakeEventSource.last = this }
  addEventListener(type: string, listener: (event: { data: string }) => void) { this.listeners[type] = listener }
  close() {}
  emit(type: string, data: unknown) { this.listeners[type]({ data: JSON.stringify(data) }) }
}

const video = { videoId: 'secret-video', title: 'Secret title' }
const snapshot = {
  devices: [{ id: 'secret-device', name: 'Secret phone', kind: 'phone', isActive: true }],
  activeDeviceId: 'secret-device', state: { video, position: 0, playing: true }, serverTime: 0, queue: [],
}

let visibility: DocumentVisibilityState = 'visible'
const log = vi.fn()
const source = () => FakeEventSource.last
const lines = () => log.mock.calls.map(call => call[0] as string)

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root

function start() {
  act(() => root.render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter><ConnectProvider /></MemoryRouter>
    </QueryClientProvider>,
  ))
}

beforeEach(() => {
  vi.useFakeTimers()
  visibility = 'visible'
  log.mockClear()
  vi.stubGlobal('EventSource', FakeEventSource)
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
  useConnectStore.setState({ enabled: true, deviceId: 'secret-own-id', deviceName: 'Secret laptop', player: null })
  setConnectionLogger(log)
  root = createRoot(document.createElement('div'))
})

afterEach(() => {
  act(() => root.unmount())
  setConnectionLogger(null)
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('connection lines in the diagnostics log', () => {
  it('does nothing without a logger', () => {
    setConnectionLogger(null)
    visibility = 'hidden'
    start()
    act(() => {
      source().onopen!()
      source().emit('snapshot', snapshot)
      source().onerror!()
    })
    expect(log).not.toHaveBeenCalled()
  })

  it('notes open, error and retry', () => {
    start()
    act(() => {
      source().onopen!()
      source().readyState = FakeEventSource.CLOSED
      source().onerror!()
    })
    act(() => { vi.advanceTimersByTime(10_000) })
    expect(lines()).toEqual(['connect open', 'connect error', 'connect retry'])
    expect(log.mock.calls[1][1]).toEqual({ readyState: 2 })
  })

  it('notes snapshots and commands only while hidden, at most once every 10 s', () => {
    start()
    act(() => source().emit('snapshot', snapshot))
    expect(log).not.toHaveBeenCalled()

    visibility = 'hidden'
    act(() => {
      source().emit('snapshot', snapshot)
      source().emit('command', { type: 'pause' })
    })
    expect(lines()).toEqual(['connect event'])
    act(() => {
      vi.advanceTimersByTime(9_999)
      source().emit('snapshot', snapshot)
    })
    expect(lines()).toHaveLength(1)
    act(() => {
      vi.advanceTimersByTime(1)
      source().emit('command', { type: 'pause' })
    })
    expect(lines()).toHaveLength(2)
  })

  it('never passes an id, a title or a device name', () => {
    visibility = 'hidden'
    start()
    act(() => {
      source().onopen!()
      source().emit('snapshot', snapshot)
      vi.advanceTimersByTime(10_000)
      source().emit('command', { type: 'load', video, position: 3 })
      source().onerror!()
    })
    expect(log).toHaveBeenCalled()
    expect(JSON.stringify(log.mock.calls).toLowerCase()).not.toContain('secret')
  })
})

describe('synced values', () => {
  it('passes the revision in a snapshot on, and nothing from an older server', () => {
    const noticed = vi.spyOn(syncedValues, 'noticed')
    start()
    act(() => source().emit('snapshot', { ...snapshot, valuesRevision: 4 }))
    act(() => source().emit('snapshot', snapshot))
    expect(noticed.mock.calls).toEqual([[4], [undefined]])
    noticed.mockRestore()
  })
})
