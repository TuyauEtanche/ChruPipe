import { describe, expect, it } from 'vitest'
import { hasOtherDevices, otherDevices, thisDeviceLabel } from './connectSheetState'
import { selectBarMode, selectRemoteAudio } from '../connect/useConnectStore'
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

describe('Connect sheet with songs and episodes (#162)', () => {
  const sound = (isPlaying: boolean, updatedAt = 1) => ({
    item: { kind: 'song' as const, id: 's1', title: 'A song', artist: 'Someone', thumbnailUrl: '', duration: 200 },
    position: 0, playing: isPlaying, speed: 1, blocked: false, updatedAt,
  })
  const video = (isPlaying: boolean, updatedAt: number) =>
    ({ ...playing('Cats', isPlaying), updatedAt }) as PlaybackState
  const withSound = (audio: ReturnType<typeof sound>) => ({ ...pc, audio })

  it('shows a song or episode, with its artist', () => {
    const [row] = otherDevices([me, withSound(sound(true))], 'me', null, null)
    expect(row).toMatchObject({ detail: 'Playing: A song, Someone', playing: true, hasVideo: false })
    expect(row.sound).not.toBeNull()
    expect(otherDevices([me, withSound(sound(false))], 'me', null, null)[0].detail).toBe('Paused: A song, Someone')
  })

  it('shows the sound when it plays, else the video when that plays, else the later report', () => {
    const row = (audio: ReturnType<typeof sound>, v: PlaybackState) => otherDevices([me, withSound(audio)], 'me', 'pc', v)[0].detail
    expect(row(sound(true, 1), video(true, 9))).toBe('Playing: A song, Someone')
    expect(row(sound(false, 9), video(true, 1))).toBe('Playing: Cats')
    expect(row(sound(false, 9), video(false, 1))).toBe('Paused: A song, Someone')
    expect(row(sound(false, 1), video(false, 9))).toBe('Paused: Cats')
  })

  it('puts the devices that play first', () => {
    const list = otherDevices([me, { ...tv, audio: sound(false) }, withSound(sound(true))], 'me', null, null)
    expect(list.map(o => o.device.id)).toEqual(['pc', 'tv'])
  })
})

describe('the song or episode another device is offered for (#162)', () => {
  const at = 1_000_000
  const audio = (isPlaying: boolean, updatedAt: number) => ({
    item: { kind: 'song' as const, id: 's1', title: 'A song', artist: '', thumbnailUrl: '', duration: 200 },
    position: 0, playing: isPlaying, speed: 1, blocked: false, updatedAt,
  })
  const state = (...devices: ConnectDevice[]) => ({ enabled: true, connected: true, deviceId: 'me', serverOffset: 0, devices })
  const pick = (...devices: ConnectDevice[]) => selectRemoteAudio(state(...devices), at)?.id ?? null

  it('is one that plays, the last reported first, else one paused less than 10 minutes ago', () => {
    expect(pick({ ...pc, audio: audio(true, at - 9000) }, { ...tv, audio: audio(true, at - 1000) })).toBe('tv')
    expect(pick({ ...pc, audio: audio(false, at - 1000) }, { ...tv, audio: audio(true, at - 9000) })).toBe('tv')
    expect(pick({ ...pc, audio: audio(false, at - 599_000) })).toBe('pc')
    expect(pick({ ...pc, audio: audio(false, at - 600_000) })).toBeNull()
    expect(pick({ ...me, audio: audio(true, at) }, pc)).toBeNull()
    expect(selectRemoteAudio({ ...state({ ...pc, audio: audio(true, at) }), connected: false }, at)).toBeNull()
  })
})

describe("each device's own video (#162)", () => {
  it('is shown on its row, also for a device that is not the active one', () => {
    const state = { video: { videoId: 'v2', title: 'Dogs' }, position: 0, playing: true, volume: 1, muted: false, captions: false, blocked: false, updatedAt: 1 }
    const [row] = otherDevices([me, { ...tv, state }], 'me', 'pc', playing('Cats'))
    expect(row).toMatchObject({ detail: 'Playing: Dogs', hasVideo: true })
    expect(row.video).toBe(state)
  })
})
