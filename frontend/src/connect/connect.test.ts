import { beforeEach, describe, expect, it } from 'vitest'
import { defaultDeviceName, deviceKind } from './device'
import { formatPairCode } from './PairDevice'
import { clockTime, livePosition, skipTo } from './position'
import { selectBarMode, selectRemoteActive, useConnectStore } from './useConnectStore'
import type { ConnectSnapshot, PlaybackState } from './types'

const UA = {
  chromeWindows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  edgeWindows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
  safariIphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  chromeIphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1',
  safariMac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
  firefoxLinux: 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0',
  androidPhone: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36',
  androidTablet: 'Mozilla/5.0 (Linux; Android 15; SM-X910) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
}

describe('device names and kinds', () => {
  it('names devices the way people would', () => {
    expect(defaultDeviceName(UA.chromeWindows)).toBe('Chrome on Windows')
    expect(defaultDeviceName(UA.edgeWindows)).toBe('Edge on Windows')
    expect(defaultDeviceName(UA.safariIphone)).toBe('Safari on iPhone')
    expect(defaultDeviceName(UA.chromeIphone)).toBe('Chrome on iPhone')
    expect(defaultDeviceName(UA.safariMac)).toBe('Safari on Mac')
    expect(defaultDeviceName(UA.firefoxLinux)).toBe('Firefox on Linux')
    expect(defaultDeviceName(UA.androidPhone)).toBe('Chrome on Android')
  })

  it('tells phones, tablets and computers apart', () => {
    expect(deviceKind(UA.chromeWindows)).toBe('computer')
    expect(deviceKind(UA.safariIphone)).toBe('phone')
    expect(deviceKind(UA.androidPhone)).toBe('phone')
    expect(deviceKind(UA.androidTablet)).toBe('tablet')
    // iPads say they're Macs, but have a touch screen
    expect(deviceKind(UA.safariMac, 5)).toBe('tablet')
    expect(defaultDeviceName(UA.safariMac, 5)).toBe('Safari on iPad')
    expect(deviceKind(UA.safariMac, 0)).toBe('computer')
  })
})

const state = (over: Partial<PlaybackState> = {}): PlaybackState => ({
  video: { videoId: 'v', duration: 100 }, position: 10, playing: true, volume: 1, muted: false,
  captions: false, blocked: false, updatedAt: 50_000, ...over,
})

describe('live position', () => {
  it('moves on while playing, using the server clock', () => {
    // This device's clock is 2 s behind the server's
    expect(livePosition(state(), 50_000 - 2_000 + 3_000, 2_000)).toBe(13)
  })
  it("stays put while paused and doesn't run past the end", () => {
    expect(livePosition(state({ playing: false }), 999_999, 0)).toBe(10)
    expect(livePosition(state(), 50_000 + 500_000, 0)).toBe(100)
    expect(livePosition(null, 0, 0)).toBe(0)
  })
  it('moves at the speed of the device that plays', () => {
    expect(livePosition(state({ speed: 2 }), 53_000, 0)).toBe(16)
    expect(livePosition(state({ speed: 0.5 }), 53_000, 0)).toBe(11.5)
    expect(livePosition(state({ speed: undefined }), 53_000, 0)).toBe(13)
    expect(livePosition(state({ speed: 2 }), 50_000 + 500_000, 0)).toBe(100)
  })
  it('skips within the video', () => {
    expect(skipTo(5, -10, 100)).toBe(0)
    expect(skipTo(95, 10, 100)).toBe(100)
    expect(skipTo(50, 10, 0)).toBe(60)
  })
  it('formats times', () => {
    expect(clockTime(75)).toBe('1:15')
    expect(clockTime(3725)).toBe('1:02:05')
    expect(clockTime(Number.NaN)).toBe('0:00')
  })
})

describe('connect store', () => {
  const initial = useConnectStore.getState()
  beforeEach(() => useConnectStore.setState({ ...initial, enabled: true, connected: true, deviceId: 'me-000000' }, true))

  const snapshot = (activeDeviceId: string | null): ConnectSnapshot => ({
    devices: [
      { id: 'me-000000', name: 'Safari on iPhone', kind: 'phone', isActive: activeDeviceId === 'me-000000' },
      { id: 'laptop-01', name: 'Chrome on Windows', kind: 'computer', isActive: activeDeviceId === 'laptop-01' },
    ],
    activeDeviceId,
    state: state(),
    serverTime: 10_000,
  })

  it('knows when another device is playing', () => {
    useConnectStore.getState().applySnapshot(snapshot('laptop-01'), 9_000)
    expect(selectRemoteActive(useConnectStore.getState())?.name).toBe('Chrome on Windows')
    expect(useConnectStore.getState().serverOffset).toBe(1_000)
  })

  it('shows no remote when this device plays, nothing plays, or it is offline or switched off', () => {
    useConnectStore.getState().applySnapshot(snapshot('me-000000'))
    expect(selectRemoteActive(useConnectStore.getState())).toBeNull()
    useConnectStore.getState().applySnapshot(snapshot(null))
    expect(selectRemoteActive(useConnectStore.getState())).toBeNull()

    useConnectStore.getState().applySnapshot(snapshot('laptop-01'))
    useConnectStore.getState().setConnected(false)
    expect(selectRemoteActive(useConnectStore.getState())).toBeNull()
    useConnectStore.getState().setConnected(true)
    useConnectStore.getState().setEnabled(false)
    expect(selectRemoteActive(useConnectStore.getState())).toBeNull()
    expect(useConnectStore.getState().devices).toEqual([])
  })
})

describe('connection bar', () => {
  const devices = [
    { id: 'me', name: 'Safari on iPhone', kind: 'phone' as const, isActive: false },
    { id: 'pc', name: 'Chrome on Windows', kind: 'computer' as const, isActive: false },
  ]
  const base = { enabled: true, connected: true, deviceId: 'me', devices, activeDeviceId: null as string | null, playback: null as PlaybackState | null }

  it('stays hidden while this device is alone, offline or switched off', () => {
    expect(selectBarMode({ ...base, devices: devices.slice(0, 1) })).toBeNull()
    expect(selectBarMode({ ...base, connected: false })).toBeNull()
    expect(selectBarMode({ ...base, enabled: false })).toBeNull()
  })

  it('shows up as soon as a second device connects, even with nothing playing', () => {
    expect(selectBarMode(base)).toBe('idle')
  })

  it('says where things play', () => {
    expect(selectBarMode({ ...base, activeDeviceId: 'pc' })).toBe('remoteTarget')
    expect(selectBarMode({ ...base, activeDeviceId: 'pc', playback: state() })).toBe('remotePlaying')
    expect(selectBarMode({ ...base, activeDeviceId: 'me', playback: state() })).toBe('here')
    // The picked device went away
    expect(selectBarMode({ ...base, activeDeviceId: 'gone' })).toBe('idle')
  })
})

describe('pairing codes', () => {
  it('are tidied while typing', () => {
    expect(formatPairCode('k7qm')).toBe('K7QM')
    expect(formatPairCode('k7qm3xpa')).toBe('K7QM-3XPA')
    expect(formatPairCode(' k7-qm 3x pa!! extra')).toBe('K7QM-3XPA')
  })
})
