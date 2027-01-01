// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import ConnectBar from './ConnectBar'
import { useConnectStore } from '../../connect/useConnectStore'
import { useModeStore } from '../../mode/appMode'
import { connectApi, queueApi } from '../../api/client'
import { useMusicStore } from '../../player/useMusicStore'

const shown = vi.hoisted(() => ({ banner: 'connect' }))
vi.mock('./bottomBanner', () => ({ useBottomBanner: () => shown.banner }))

let root: Root
let host: HTMLDivElement

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

beforeEach(() => {
  vi.spyOn(queueApi, 'list').mockResolvedValue([])
  useModeStore.setState({ mode: 'videos' })
  useConnectStore.setState({
    enabled: true, connected: true, deviceId: 'me-000000', activeDeviceId: 'laptop-01',
    devices: [
      { id: 'me-000000', name: 'Phone', kind: 'phone', isActive: false },
      { id: 'laptop-01', name: 'Laptop', kind: 'computer', isActive: true },
    ],
    playback: { video: { videoId: 'abc', title: 'A video' }, position: 0, playing: false, volume: 1, muted: false, captions: false, blocked: false, updatedAt: 0 },
  })
  host = document.createElement('div')
  root = createRoot(host)
  act(() => root.render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter><ConnectBar /></MemoryRouter>
    </QueryClientProvider>,
  ))
})

afterEach(() => { act(() => root.unmount()); vi.restoreAllMocks(); vi.useRealTimers(); shown.banner = 'connect' })

describe('ConnectBar with its sheet closed', () => {
  it("doesn't read the video queue", () => {
    expect(host.querySelector('[aria-label="Playing on Laptop. Open the remote"]')).not.toBeNull()
    expect(queueApi.list).not.toHaveBeenCalled()
  })
})

describe("ConnectBar with another device's song (#162)", () => {
  const audio = (playing: boolean) => ({
    item: { kind: 'song' as const, id: 's1', title: 'A song', artist: 'Someone', thumbnailUrl: '', duration: 200 },
    position: 0, playing, speed: 1, blocked: false, updatedAt: Date.now(),
  })
  const laptop = (playing: boolean) => ({ id: 'laptop-01', name: 'Laptop', kind: 'computer' as const, isActive: false, audio: audio(playing) })
  const show = (playing: boolean) => act(() => {
    shown.banner = 'sound'
    useModeStore.setState({ mode: 'music' })
    useConnectStore.setState({ devices: [laptop(playing)] })
  })
  const button = (label: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)

  it('pauses it, shows it is working, and says when there is no answer', async () => {
    vi.useFakeTimers()
    const command = vi.spyOn(connectApi, 'audioCommand').mockResolvedValue({} as never)
    show(true)
    expect(host.textContent).toContain('A song')
    expect(host.textContent).toContain('Playing on Laptop')
    await act(async () => button('Pause')!.click())
    expect(command).toHaveBeenCalledWith('laptop-01', { type: 'pause', position: undefined })
    expect(button('Pause')!.getAttribute('aria-busy')).toBe('true')
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000) })
    expect(host.textContent).toContain("Laptop didn't answer. Open StaveCast on it.")
  })

  it('stops working when the device reports the change', async () => {
    vi.spyOn(connectApi, 'audioCommand').mockResolvedValue({} as never)
    show(true)
    await act(async () => button('Pause')!.click())
    show(false)
    expect(button('Play')!.getAttribute('aria-busy')).toBe('false')
    expect(host.textContent).toContain('Paused on Laptop')
  })

  it('opens the Devices sheet on a tap', () => {
    show(true)
    act(() => host.querySelector<HTMLElement>('[aria-label="Playing on Laptop. Open Devices"]')!.click())
    expect(useMusicStore.getState().connectOpen).toBe(true)
  })
})

describe('ConnectBar with two devices playing (#162)', () => {
  it('says so, and opens the Devices sheet', () => {
    const state = (title: string) => ({ video: { videoId: title, title }, position: 0, playing: true, volume: 1, muted: false, captions: false, blocked: false, updatedAt: 1 })
    act(() => useConnectStore.setState({
      devices: [
        { id: 'me-000000', name: 'Phone', kind: 'phone', isActive: false, state: state('a') },
        { id: 'laptop-01', name: 'Laptop', kind: 'computer', isActive: true, state: state('b') },
      ],
    }))
    const bar = host.querySelector<HTMLButtonElement>('[aria-label="2 devices playing. Open Devices"]')!
    expect(bar.textContent).toContain('Laptop')
    act(() => bar.click())
    expect(useMusicStore.getState().connectOpen).toBe(true)
    useMusicStore.setState({ connectOpen: false })
  })
})
