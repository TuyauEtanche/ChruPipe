// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import ConnectBar from './ConnectBar'
import { useConnectStore } from '../../connect/useConnectStore'
import { useModeStore } from '../../mode/appMode'
import { queueApi } from '../../api/client'

vi.mock('./bottomBanner', () => ({ useBottomBanner: () => 'connect' }))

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

afterEach(() => { act(() => root.unmount()); vi.restoreAllMocks() })

describe('ConnectBar with its sheet closed', () => {
  it("doesn't read the video queue", () => {
    expect(host.querySelector('[aria-label="Playing on Laptop. Open the remote"]')).not.toBeNull()
    expect(queueApi.list).not.toHaveBeenCalled()
  })
})
