// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

const api = vi.hoisted(() => ({ command: vi.fn(async () => {}), audioCommand: vi.fn(async () => {}) }))
const synced = vi.hoisted(() => ({ value: null as string | null, set: vi.fn() }))
vi.mock('../api/client', () => ({ connectApi: api }))
vi.mock('./syncedValues', () => ({
  syncedValues: { set: synced.set, noticed: vi.fn(), useSyncedValue: () => synced.value },
}))

import TwoDevicesBar from './TwoDevicesBar'
import { useBarStore } from './useTwoDevicesBar'
import { BAR_DELAY_MS, NO_BAR } from './twoDevices'
import { showPaused } from './twoDevicesActions'
import { useConnectStore } from './useConnectStore'
import { useSnackbar, hideMessage } from '../components/ui/snackbarStore'
import type { ConnectDevice } from './types'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const watching = { video: { videoId: 'v', title: 'A video' }, position: 0, playing: true, updatedAt: 2 } as ConnectDevice['state']
const listening = { item: { title: 'A song' }, playing: true, updatedAt: 1 } as ConnectDevice['audio']
const me: ConnectDevice = { id: 'me', name: 'Phone', kind: 'phone', isActive: true, state: watching }
const pc: ConnectDevice = { id: 'pc', name: 'Office PC', kind: 'computer', isActive: false, state: watching }
const tv: ConnectDevice = { id: 'tv', name: 'TV', kind: 'tv', isActive: false, audio: listening }

let root: Root
let host: HTMLDivElement
const onChange = vi.fn()
const pass = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms) }) }
const press = async (name: string) => {
  const found = [...host.querySelectorAll('button')].find(b => b.textContent === name || b.getAttribute('aria-label') === name)!
  await act(async () => found.click())
}
const message = () => useSnackbar.getState().message
const runAction = () => act(async () => message()!.action!.run())

async function show(devices: ConnectDevice[]) {
  useConnectStore.setState({ enabled: true, connected: true, deviceId: 'me', devices })
  await act(async () => root.render(<TwoDevicesBar onChange={onChange} />))
  await pass(BAR_DELAY_MS)
}

beforeEach(() => {
  vi.useFakeTimers()
  synced.value = null
  useBarStore.setState(NO_BAR, true)
  host = document.createElement('div')
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  hideMessage()
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe('the bar', () => {
  it('names the other device and what it plays, and not before 2 seconds', async () => {
    useConnectStore.setState({ enabled: true, connected: true, deviceId: 'me', devices: [me, pc] })
    await act(async () => root.render(<TwoDevicesBar onChange={onChange} />))
    expect(host.textContent).toBe('')
    await pass(BAR_DELAY_MS)
    expect(host.textContent).toContain('Also playing on Office PC')
    expect(host.textContent).toContain('A video')
  })

  it('pauses it there, and Undo plays it again without pausing anyone', async () => {
    await show([me, pc])
    await press('Pause it there')
    expect(synced.set).toHaveBeenLastCalledWith('playback.together', 'one')
    expect(api.command).toHaveBeenLastCalledWith({ type: 'pause', by: 'me' }, 'pc')
    expect(message()!.text).toBe('Paused there. From now on, one device plays at a time.')
    await runAction()
    expect(synced.set).toHaveBeenLastCalledWith('playback.together', null)
    expect(api.command).toHaveBeenLastCalledWith({ type: 'play', together: true }, 'pc')
  })

  it('pauses several, each by what it plays', async () => {
    await show([me, pc, tv])
    expect(host.textContent).toContain('Also playing on 2 devices')
    await press('Pause them')
    expect(api.command).toHaveBeenCalledWith({ type: 'pause', by: 'me' }, 'pc')
    expect(api.audioCommand).toHaveBeenCalledWith('tv', { type: 'pause' })
  })

  it('keeps both, and Change opens Devices', async () => {
    await show([me, pc])
    await press('Keep both')
    expect(synced.set).toHaveBeenLastCalledWith('playback.together', 'both')
    expect(api.command).not.toHaveBeenCalled()
    expect(message()!.text).toBe('Both will keep playing. Change it under Devices.')
    await runAction()
    expect(onChange).toHaveBeenCalled()
  })

  it('goes away on "Not now" and remembers nothing', async () => {
    await show([me, pc])
    await press('Not now')
    await pass(10_000)
    expect(host.textContent).toBe('')
    expect(synced.set).not.toHaveBeenCalled()
  })

  it('does not show once a choice was made', async () => {
    synced.value = 'both'
    await show([me, pc])
    expect(host.textContent).toBe('')
  })
})

describe('what the server paused', () => {
  it('is said, and Undo plays it again', async () => {
    useConnectStore.setState({ devices: [me, pc, tv] })
    showPaused([{ id: 'tv', sound: true }])
    expect(message()!.text).toBe('Paused on TV')
    await runAction()
    expect(api.audioCommand).toHaveBeenLastCalledWith('tv', { type: 'play', together: true })
    expect(synced.set).not.toHaveBeenCalled()
  })
})
