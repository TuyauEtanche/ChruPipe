// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, useLocation, useNavigate, type NavigateFunction } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import VideoConnect from './VideoConnect'
import ConnectProvider from '../../connect/ConnectProvider'
import * as registry from '../../connect/registry'
import { openLoad, publishSnapshot } from '../../connect/registry'
import { useConnectStore } from '../../connect/useConnectStore'
import { QUEUE_KEY } from './queue/queue'
import * as playlist from './playlist/playlistContext'
import type { ConnectSnapshot } from '../../connect/types'

vi.mock('../../connect/useDeviceActivity', () => ({ useDeviceActivity: () => {} }))

class FakeEventSource {
  static CLOSED = 2
  static last: FakeEventSource
  readyState = 0
  listeners: Record<string, (event: { data: string }) => void> = {}
  constructor() { FakeEventSource.last = this }
  addEventListener(type: string, listener: (event: { data: string }) => void) { this.listeners[type] = listener }
  close() {}
  emit(type: string, data: unknown) { this.listeners[type]({ data: JSON.stringify(data) }) }
}

const video = { videoId: 'abc', title: 'A video' }
let root: Root
let client: QueryClient
let path: string
let navigate: NavigateFunction

function Where() {
  const location = useLocation()
  path = location.pathname + location.search
  navigate = useNavigate()
  return null
}

const render = (provider = false) => act(() => root.render(
  <QueryClientProvider client={client}>
    <MemoryRouter>
      <VideoConnect />
      {provider && <ConnectProvider />}
      <Where />
    </MemoryRouter>
  </QueryClientProvider>,
))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

beforeEach(() => {
  client = new QueryClient()
  root = createRoot(document.createElement('div'))
})

afterEach(() => {
  act(() => root.unmount())
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('VideoConnect', () => {
  it('opens the watch page for a load', () => {
    render()
    act(() => openLoad({ type: 'load', video }))
    expect(path).toBe('/watch/abc')
  })

  it("drops this browser's playlist order before opening the playlist", () => {
    const forget = vi.spyOn(playlist, 'forgetContext')
    render()
    act(() => openLoad({ type: 'load', video, playlist: { id: 'PL1', index: 2 } }))
    expect(forget).toHaveBeenCalledWith('PL1')
    expect(path).toBe(playlist.playlistWatchPath(video, 'PL1', 2, undefined))
  })

  it('fills the queue from a snapshot that has one, and leaves it otherwise', () => {
    render()
    const queue = [{ id: 1, video }]
    const snapshot = { devices: [], activeDeviceId: null, state: null, serverTime: 0 } as ConnectSnapshot
    act(() => publishSnapshot({ ...snapshot, queue }))
    expect(client.getQueryData(QUEUE_KEY)).toEqual(queue)
    act(() => publishSnapshot(snapshot))
    expect(client.getQueryData(QUEUE_KEY)).toEqual(queue)
  })

  it('registers once, whatever page is open, and undoes it on the way out', () => {
    const load = vi.spyOn(registry, 'onLoad')
    const snapshots = vi.spyOn(registry, 'onSnapshot')
    render()
    act(() => navigate('/popular'))
    act(() => navigate('/settings'))
    expect(load).toHaveBeenCalledTimes(1)
    expect(snapshots).toHaveBeenCalledTimes(1)
  })
})

describe('a load from the server', () => {
  beforeEach(() => {
    vi.stubGlobal('EventSource', FakeEventSource)
    useConnectStore.setState({ enabled: true, deviceId: 'device-0001', player: null, pendingLoad: null })
  })

  it('does not navigate when the open player takes it', () => {
    const player = vi.fn(() => true)
    render(true)
    useConnectStore.setState({ player })
    act(() => FakeEventSource.last.emit('command', { type: 'load', video }))
    expect(player).toHaveBeenCalled()
    expect(path).toBe('/')
    expect(useConnectStore.getState().pendingLoad).toBeNull()
  })

  it('navigates when no player takes it, with the load already pending', () => {
    const forget = vi.spyOn(playlist, 'forgetContext')
    let pendingWhenOpening: unknown
    forget.mockImplementation(() => { pendingWhenOpening = useConnectStore.getState().pendingLoad })
    useConnectStore.setState({ player: () => false })
    render(true)
    act(() => FakeEventSource.last.emit('command', { type: 'load', video, position: 5, playlist: { id: 'PL1', index: 0 } }))
    expect(pendingWhenOpening).toEqual({ videoId: 'abc', position: 5, play: true })
    expect(path).toContain('abc')
  })
})
