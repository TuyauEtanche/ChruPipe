// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import ConnectSheet from './ConnectSheet'
import { useMusicStore } from './useMusicStore'
import { useModeStore } from '../mode/appMode'
import { useConnectStore } from '../connect/useConnectStore'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

afterEach(() => vi.useRealTimers())

describe('Connect sheet on the videos side (#162)', () => {
  it('opens the video device list once: closing the sheet behind it does not remount it', async () => {
    vi.useFakeTimers()
    useModeStore.setState({ mode: 'videos' })
    useConnectStore.setState({ enabled: true, connected: true, deviceId: 'me-000000', devices: [] })
    useMusicStore.setState({ connectOpen: true })
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    act(() => root.render(<ConnectSheet />))
    const picker = () => document.querySelector('[aria-label="Choose a device"]')

    const open = Array.from(document.querySelectorAll('button')).find(b => b.textContent?.includes('Choose where videos play'))!
    act(() => open.click())
    const first = picker()
    expect(first).not.toBeNull()
    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })

    expect(useMusicStore.getState().connectOpen).toBe(false)
    expect(picker()).toBe(first)
    act(() => root.unmount())
    host.remove()
  })
})
