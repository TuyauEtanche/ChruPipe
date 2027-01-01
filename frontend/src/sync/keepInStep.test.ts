import { describe, expect, it } from 'vitest'
import { isReady, keepInStep, type StepInput, type SyncPlayback } from './keepInStep'

const NOW = 1_000_000
/** Playing for 100 s from 0: the party is at 100 */
const playing: SyncPlayback = { phase: 'playing', position: 0, at: NOW - 100_000, speed: 1 }
const base: StepInput = {
  now: NOW, playback: playing, duration: 600, position: 100, paused: false, ended: false, canPlay: true,
  seeking: false, safari: false, rate: 1, lastJump: null,
}
const step = (input: Partial<StepInput> = {}) => keepInStep({ ...base, ...input })
const still = (phase: 'paused' | 'gathering', position = 100): SyncPlayback => ({ phase, position, at: NOW, speed: 1 })

describe('paused or gathering', () => {
  it.each(['paused', 'gathering'] as const)('%s: stops a playing player, and places one that is off', phase => {
    expect(step({ playback: still(phase) })).toEqual({ type: 'stop' })
    expect(step({ playback: still(phase), paused: true, position: 100.4 })).toEqual({ type: 'place', position: 100 })
    expect(step({ playback: still(phase), paused: true, position: 100.3 })).toEqual({ type: 'nothing' })
    expect(step({ playback: still(phase), paused: true, position: 50, seeking: true })).toEqual({ type: 'nothing' })
  })
})

describe('playing', () => {
  it('stops and places before the common start, then starts at it', () => {
    const playback = { ...playing, position: 100, at: NOW + 500 }
    expect(step({ playback })).toEqual({ type: 'stop' })
    expect(step({ playback, paused: true, position: 99 })).toEqual({ type: 'place', position: 100 })
    expect(step({ playback, paused: true })).toEqual({ type: 'startAt', time: NOW + 500 })
  })

  it('starts a paused player that is able to, jumping first when more than 1 s off', () => {
    expect(step({ paused: true, position: 99.5 })).toEqual({ type: 'start' })
    expect(step({ paused: true, position: 98.9 })).toEqual({ type: 'jump', position: 100 })
    expect(step({ paused: true, position: 98.9, lastJump: { at: NOW - 5_000, took: 0 } })).toEqual({ type: 'start' })
    expect(step({ paused: true, canPlay: false })).toEqual({ type: 'nothing' })
  })

  it('keeps normal speed when close', () => {
    expect(step({ position: 100.29 })).toEqual({ type: 'rate', value: 1 })
  })

  it('goes 5% faster or slower from 0.3 s, until within 0.1 s', () => {
    expect(step({ position: 99.5 })).toEqual({ type: 'rate', value: 1.05 })
    expect(step({ position: 102.5 })).toEqual({ type: 'rate', value: 0.95 })
    expect(step({ position: 99.8, rate: 1.05 })).toEqual({ type: 'rate', value: 1.05 })
    expect(step({ position: 99.95, rate: 1.05 })).toEqual({ type: 'rate', value: 1 })
  })

  it('jumps beyond 2.5 s, at most once in 10 s, ahead by what the last one took', () => {
    expect(step({ position: 97.4 })).toEqual({ type: 'jump', position: 100 })
    expect(step({ position: 97.4, lastJump: { at: NOW - 10_000, took: 0.8 } })).toEqual({ type: 'jump', position: 100.8 })
    expect(step({ position: 97.4, lastJump: { at: NOW - 10_000, took: 9 } })).toEqual({ type: 'jump', position: 102 })
    expect(step({ position: 97.4, lastJump: { at: NOW - 9_999, took: 0 } })).toEqual({ type: 'rate', value: 1.05 })
  })

  it('only jumps in Safari: beyond 1 s, at most once in 20 s', () => {
    expect(step({ safari: true, position: 99.2 })).toEqual({ type: 'rate', value: 1 })
    expect(step({ safari: true, position: 98.9 })).toEqual({ type: 'jump', position: 100 })
    expect(step({ safari: true, position: 98.9, lastJump: { at: NOW - 19_999, took: 0 } })).toEqual({ type: 'rate', value: 1 })
    expect(step({ safari: true, position: 98.9, lastJump: { at: NOW - 20_000, took: 0 } })).toEqual({ type: 'jump', position: 100 })
  })

  it('follows the party speed', () => {
    expect(step({ playback: { ...playing, speed: 2 }, position: 200 })).toEqual({ type: 'rate', value: 1 })
  })

  it('lets the end run out by itself', () => {
    expect(step({ duration: 102.9, position: 90 })).toEqual({ type: 'nothing' })
    expect(step({ duration: 102, ended: true, paused: true, position: 102 })).toEqual({ type: 'nothing' })
    // One still paused there has to be started all the same
    expect(step({ duration: 102, position: 100, paused: true })).toEqual({ type: 'start' })
    expect(step({ duration: 103.1, position: 90 })).toEqual({ type: 'jump', position: 100 })
  })

  it('brings back a player that ended before the party did', () => {
    const lastJump = { at: NOW - 1_000, took: 0 }
    expect(step({ ended: true, paused: true, position: 600, lastJump })).toEqual({ type: 'jump', position: 100 })
  })

  it('makes a paused player near the end jump first, when more than 1 s off', () => {
    const lastJump = { at: NOW - 1_000, took: 0 }
    expect(step({ duration: 102, paused: true, position: 50, lastJump })).toEqual({ type: 'jump', position: 100 })
    expect(step({ duration: 102, paused: true, position: 99.5 })).toEqual({ type: 'start' })
  })

  it('does not pile a jump on a seek', () => {
    expect(step({ position: 20, seeking: true })).toEqual({ type: 'nothing' })
  })
})

describe('when the video has ended for the party', () => {
  const over = still('paused', 600)
  it('stops, and never seeks a player back to the rounded end', () => {
    expect(step({ playback: over, position: 300 })).toEqual({ type: 'stop' })
    expect(step({ playback: over, position: 600.9, paused: true, ended: true })).toEqual({ type: 'nothing' })
  })
})

describe('isReady', () => {
  const ready = { target: 10, position: 10, seeking: false, readyState: 3, safari: false, currentDataSince: null, now: 5_000 }
  it('is in place, not seeking, with data ahead', () => {
    expect(isReady(ready)).toBe(true)
    expect(isReady({ ...ready, position: 10.4 })).toBe(false)
    expect(isReady({ ...ready, seeking: true })).toBe(false)
    expect(isReady({ ...ready, readyState: 2, currentDataSince: 0 })).toBe(false)
  })

  it('accepts current data in Safari after a second', () => {
    const safari = { ...ready, safari: true, readyState: 2 }
    expect(isReady({ ...safari, currentDataSince: 4_001 })).toBe(false)
    expect(isReady({ ...safari, currentDataSince: 4_000 })).toBe(true)
  })
})
