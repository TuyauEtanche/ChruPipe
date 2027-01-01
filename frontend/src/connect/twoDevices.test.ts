import { describe, expect, it } from 'vitest'
import { BAR_DELAY_MS, devicesPlaying, dismissBar, NO_BAR, othersPlaying, playingOn, QUIET_MS, stepBar, type BarState } from './twoDevices'
import type { ConnectDevice } from './types'

const video = (playing: boolean, updatedAt = 1) =>
  ({ video: { videoId: 'v', title: 'A video' }, position: 0, playing, updatedAt }) as ConnectDevice['state']
const sound = (playing: boolean, updatedAt = 1) =>
  ({ item: { title: 'A song' }, playing, updatedAt }) as ConnectDevice['audio']
const device = (id: string, extra: Partial<ConnectDevice> = {}): ConnectDevice =>
  ({ id, name: id, kind: 'computer', isActive: false, ...extra })

describe('what a device plays', () => {
  it('is its sound or video, the latest of the two, and nothing when paused', () => {
    expect(playingOn(device('a'))).toBeNull()
    expect(playingOn(device('a', { state: video(false), audio: sound(false) }))).toBeNull()
    expect(playingOn(device('a', { state: video(true), audio: sound(false) }))?.kind).toBe('video')
    expect(playingOn(device('a', { state: video(true, 2), audio: sound(true, 1) }))?.kind).toBe('video')
    expect(playingOn(device('a', { state: video(true, 1), audio: sound(true, 2) }))?.kind).toBe('sound')
  })

  it('lists the other devices that play, the latest first, and none while offline', () => {
    const devices = [device('me', { state: video(true) }), device('a', { audio: sound(true, 1) }), device('b', { state: video(true, 5) })]
    const seen = { enabled: true, connected: true, devices, deviceId: 'me' }
    expect(othersPlaying(seen).map(d => d.id)).toEqual(['b', 'a'])
    expect(devicesPlaying(seen)).toBe(3)
    expect(othersPlaying({ ...seen, connected: false })).toEqual([])
    expect(devicesPlaying({ ...seen, enabled: false })).toBe(0)
  })
})

describe('when the bar asks', () => {
  const step = (state: BarState, now: number, others = ['a'], extra: { unset?: boolean; herePlays?: boolean } = {}) =>
    stepBar(state, { now, others, unset: true, herePlays: true, ...extra })

  it('shows once two have played for 2 seconds', () => {
    const first = step(NO_BAR, 1000)
    expect(first.show).toBe(false)
    expect(first.wakeAt).toBe(1000 + BAR_DELAY_MS)
    expect(step(first.state, 1000 + BAR_DELAY_MS).show).toBe(true)
  })

  it('never when a choice was made or this device is silent, and counts the 2 seconds afresh', () => {
    const first = step(NO_BAR, 0)
    for (const extra of [{ unset: false }, { herePlays: false }]) {
      const quiet = step(first.state, 5000, ['a'], extra)
      expect(quiet.show).toBe(false)
      expect(step(quiet.state, 5001).show).toBe(false)
    }
  })

  it('stays away after "Not now" across a short gap, and asks again after 60 seconds of silence', () => {
    const dismissed = dismissBar(NO_BAR, ['a'])
    expect(step(dismissed, 10_000).show).toBe(false)
    const silent = step(dismissed, 10_000, [])
    const back = step(silent.state, 10_000 + QUIET_MS - 1)
    expect(step(back.state, 10_000 + QUIET_MS + BAR_DELAY_MS).show).toBe(false)

    const long = step(silent.state, 10_000 + QUIET_MS, [])
    const again = step(long.state, 80_000)
    expect(step(again.state, 80_000 + BAR_DELAY_MS).show).toBe(true)
  })

  it('asks about a device it was not put away for', () => {
    const first = step(dismissBar(NO_BAR, ['a']), 0, ['a', 'b'])
    expect(step(first.state, BAR_DELAY_MS, ['a', 'b']).show).toBe(true)
  })
})
