// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import RemoteControls from '../../../connect/RemoteControls'
import { useConnectStore } from '../../../connect/useConnectStore'
import { queueApi } from '../../../api/client'
import { QUEUE_KEY, useRemoteNext } from './queue'

let root: Root
let host: HTMLDivElement
let client: QueryClient

function Controls() {
  return <RemoteControls next={useRemoteNext()} />
}

const render = () => act(() => root.render(<QueryClientProvider client={client}><Controls /></QueryClientProvider>))
const button = () => host.querySelector<HTMLButtonElement>('button[aria-label^="Next"]')

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } })
  client.setQueryData(QUEUE_KEY, [{ id: 1, video: { videoId: 'abc', title: 'Queued one' } }])
  useConnectStore.setState({
    activeDeviceId: 'laptop-01',
    playback: { video: { videoId: 'now' }, position: 0, playing: false, volume: 1, muted: false, captions: false, blocked: false, updatedAt: 0 },
  })
  host = document.createElement('div')
  root = createRoot(host)
})

afterEach(() => { act(() => root.unmount()); vi.restoreAllMocks() })

describe('the remote Next button', () => {
  it('plays the queued video on the active device', () => {
    const next = vi.spyOn(queueApi, 'next').mockResolvedValue({} as never)
    render()
    expect(button()?.getAttribute('aria-label')).toBe('Next: Queued one')
    act(() => button()!.click())
    expect(next).toHaveBeenCalledWith('laptop-01')
  })

  it('is absent with an empty queue', () => {
    client.setQueryData(QUEUE_KEY, [])
    render()
    expect(button()).toBeNull()
  })

  it('is absent without an active device', () => {
    useConnectStore.setState({ activeDeviceId: null })
    render()
    expect(button()).toBeNull()
  })
})
