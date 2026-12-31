import { describe, expect, it } from 'vitest'
import { hasOtherDevices, otherDevices, thisDeviceLabel } from './connectSheetState'
import { selectBarMode } from '../connect/useConnectStore'
import { showsConnectBar } from '../components/layout/ConnectBar'
import type { ConnectDevice, PlaybackState } from '../connect/types'

const dev = (id: string, name: string, kind: ConnectDevice['kind'] = 'computer'): ConnectDevice =>
  ({ id, name, kind, isActive: false })
const me = dev('me', 'Safari on iPhone', 'phone')
const pc = dev('pc', 'TUYAU-PC')
const tv = dev('tv', 'Living room', 'tv')
const playing = (title: string, isPlaying = true) =>
  ({ video: { videoId: 'v1', title }, position: 0, playing: isPlaying } as unknown as PlaybackState)

describe('Connect sheet', () => {
  it('names this device like the phone it is', () => {
    expect(thisDeviceLabel('Safari on iPhone')).toBe('This iPhone')
    expect(thisDeviceLabel('Safari on iPad')).toBe('This iPad')
    expect(thisDeviceLabel('Chrome on Windows')).toBe('This device')
  })

  it('lists your other devices, not this one', () => {
    const list = otherDevices([me, pc], 'me', null, null)
    expect(list.map(o => o.device.name)).toEqual(['TUYAU-PC'])
    expect(list[0].detail).toBe('Connected')
  })

  it('puts the device playing a video first, with what it plays', () => {
    const list = otherDevices([me, tv, pc], 'me', 'pc', playing('Cats'))
    expect(list[0]).toMatchObject({ device: pc, hasVideo: true, detail: 'Playing: Cats' })
    expect(otherDevices([me, pc], 'me', 'pc', playing('Cats', false))[0].detail).toBe('Paused: Cats')
  })

  it('lights the devices button only when another device is connected', () => {
    expect(hasOtherDevices(true, true, [me, pc], 'me')).toBe(true)
    expect(hasOtherDevices(true, true, [me], 'me')).toBe(false)
    expect(hasOtherDevices(false, true, [me, pc], 'me')).toBe(false)
    expect(hasOtherDevices(true, false, [me, pc], 'me')).toBe(false)
  })
})

describe('devices bar at the bottom', () => {
  const base = { enabled: true, connected: true, devices: [me, pc], deviceId: 'me', activeDeviceId: 'pc', playback: playing('Cats') }
  it('is gone on the Music side (the devices button opens Connect instead)', () => {
    expect(showsConnectBar('music', selectBarMode(base))).toBe(false)
    expect(showsConnectBar('music', selectBarMode({ ...base, activeDeviceId: null }))).toBe(false)
  })
  it('stays on the videos side', () => {
    expect(showsConnectBar('videos', selectBarMode(base))).toBe(true)
    expect(showsConnectBar('videos', null)).toBe(false)
  })
})
