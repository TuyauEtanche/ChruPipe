import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createSleepController, formatRemaining, remainingMs, sleepExpired, type SleepTimer } from './sleepTimer'

function setup() {
  let t = 1_000_000
  const timers = new Map<number, { fn: () => void; at: number }>()
  let id = 0
  const changes: (SleepTimer | null)[] = []
  const onFire = vi.fn()
  const c = createSleepController({
    now: () => t,
    setTimer: (fn, ms) => { timers.set(++id, { fn, at: t + ms }); return id },
    clearTimer: h => { timers.delete(h as number) },
    onFire,
    onChange: x => changes.push(x),
  })
  /** Moves the clock; due timers fire like real ones */
  const advance = (ms: number) => {
    t += ms
    for (const [k, v] of [...timers]) if (v.at <= t) { timers.delete(k); v.fn() }
  }
  return { c, advance, timers, changes, onFire, setNow: (x: number) => { t = x } }
}

describe('sleep timer maths', () => {
  it('counts down and expires', () => {
    const timer: SleepTimer = { mode: 'time', endsAt: 5000 }
    expect(remainingMs(timer, 2000)).toBe(3000)
    expect(remainingMs(timer, 9000)).toBe(0)
    expect(sleepExpired(timer, 4999)).toBe(false)
    expect(sleepExpired(timer, 5000)).toBe(true)
    expect(sleepExpired({ mode: 'track', trackId: 'a' }, 1e12)).toBe(false)
    expect(sleepExpired(null, 1e12)).toBe(false)
  })
  it('formats the countdown', () => {
    expect(formatRemaining(65_000)).toBe('1:05')
    expect(formatRemaining(3_725_000)).toBe('1:02:05')
    expect(formatRemaining(-5)).toBe('0:00')
  })
})

describe('sleep timer controller', () => {
  let s: ReturnType<typeof setup>
  beforeEach(() => { s = setup() })

  it('fires once after the time and clears itself', () => {
    s.c.startIn(10)
    expect(s.c.timer).toEqual({ mode: 'time', endsAt: 1_000_000 + 600_000 })
    s.advance(599_000)
    expect(s.onFire).not.toHaveBeenCalled()
    s.advance(1_000)
    expect(s.onFire).toHaveBeenCalledTimes(1)
    expect(s.c.timer).toBeNull()
    s.advance(10 * 60_000)
    expect(s.onFire).toHaveBeenCalledTimes(1)
  })

  it('cancelling stops it from firing', () => {
    s.c.startIn(5)
    s.c.cancel()
    expect(s.c.timer).toBeNull()
    expect(s.timers.size).toBe(0)
    s.advance(10 * 60_000)
    expect(s.onFire).not.toHaveBeenCalled()
  })

  it('starting again replaces the old one (no double fire)', () => {
    s.c.startIn(5)
    s.c.startIn(30)
    expect(s.timers.size).toBe(1)
    s.advance(6 * 60_000)
    expect(s.onFire).not.toHaveBeenCalled()
    s.advance(25 * 60_000)
    expect(s.onFire).toHaveBeenCalledTimes(1)
  })

  it('0 or junk minutes turns it off', () => {
    s.c.startIn(5)
    s.c.startIn(0)
    expect(s.c.timer).toBeNull()
    expect(s.timers.size).toBe(0)
    s.c.startIn(NaN)
    expect(s.c.timer).toBeNull()
  })

  it('check() fires an overdue timer the browser never woke (screen locked)', () => {
    s.c.startIn(5)
    s.setNow(1_000_000 + 6 * 60_000) // clock moved, timer callback never ran
    s.c.check()
    expect(s.onFire).toHaveBeenCalledTimes(1)
    expect(s.c.timer).toBeNull()
    expect(s.timers.size).toBe(0)
    s.c.check()
    expect(s.onFire).toHaveBeenCalledTimes(1)
  })

  it('check() does nothing before the time', () => {
    s.c.startIn(5)
    s.c.check()
    expect(s.onFire).not.toHaveBeenCalled()
  })

  it('end-of-track: stops at the end once, then clears', () => {
    s.c.startAtTrackEnd('ep1')
    expect(s.c.trackEnded()).toBe(true)
    expect(s.c.timer).toBeNull()
    expect(s.c.trackEnded()).toBe(false)
  })

  it('end-of-track follows manual track changes', () => {
    s.c.startAtTrackEnd('ep1')
    s.c.trackChanged('ep2')
    expect(s.c.timer).toEqual({ mode: 'track', trackId: 'ep2' })
    expect(s.c.trackEnded()).toBe(true)
  })

  it('track changes leave a time timer alone', () => {
    s.c.startIn(5)
    const before = s.c.timer
    s.c.trackChanged('ep2')
    expect(s.c.timer).toBe(before)
    expect(s.c.trackEnded()).toBe(false)
    expect(s.c.timer).toBe(before)
  })

  it('switching from time to end-of-track cancels the pending timeout', () => {
    s.c.startIn(5)
    s.c.startAtTrackEnd('a')
    expect(s.timers.size).toBe(0)
    s.advance(10 * 60_000)
    expect(s.onFire).not.toHaveBeenCalled()
  })

  it('reports every change, including turning off, but not a no-op cancel', () => {
    s.c.cancel()
    expect(s.changes).toEqual([])
    s.c.startIn(5)
    s.c.cancel()
    expect(s.changes.map(x => x?.mode ?? null)).toEqual(['time', null])
  })
})
