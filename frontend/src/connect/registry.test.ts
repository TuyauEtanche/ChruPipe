import { afterEach, describe, expect, it, vi } from 'vitest'
import { addActivity, anyActivity, onLoad, onSnapshot, openLoad, publishSnapshot, type LoadCommand } from './registry'
import type { ConnectSnapshot } from './types'

const load: LoadCommand = { type: 'load', video: { videoId: 'abc' } }
const snapshot = { devices: [], activeDeviceId: null, state: null, serverTime: 0 } as ConnectSnapshot
const undo: (() => void)[] = []
const later = (stop: () => void) => { undo.push(stop); return stop }

afterEach(() => { undo.splice(0).forEach(stop => stop()); vi.restoreAllMocks() })

describe('registry', () => {
  it('opens a load with the last one registered only', () => {
    const first = vi.fn()
    const second = vi.fn()
    const undoFirst = later(onLoad(first))
    const undoSecond = later(onLoad(second))
    undoFirst() // the older one: changes nothing
    openLoad(load)
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledWith(load)
    undoSecond()
    openLoad(load)
    expect(second).toHaveBeenCalledTimes(1)
  })

  it('gives every snapshot listener each snapshot, even after one throws', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const heard = vi.fn()
    later(onSnapshot(() => { throw new Error('broken') }))
    const stop = later(onSnapshot(heard))
    expect(() => publishSnapshot(snapshot)).not.toThrow()
    expect(heard).toHaveBeenCalledWith(snapshot)
    stop()
    publishSnapshot(snapshot)
    expect(heard).toHaveBeenCalledTimes(1)
  })

  it('says whether any player is playing', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(anyActivity()).toBe(false)
    later(addActivity(() => { throw new Error('broken') }))
    later(addActivity(() => false))
    expect(anyActivity()).toBe(false)
    const stop = later(addActivity(() => true))
    expect(anyActivity()).toBe(true)
    stop()
    expect(anyActivity()).toBe(false)
  })

  it('throws nothing when opening a load fails', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    later(onLoad(() => { throw new Error('broken') }))
    expect(() => openLoad(load)).not.toThrow()
  })
})
