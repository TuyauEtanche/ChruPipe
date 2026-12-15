import { describe, expect, it } from 'vitest'
import {
  idleInterruption, intentChanged, interruptionEnded, interruptionStarted, pausedBySystem, SYSTEM_PAUSE_WINDOW_MS,
} from './interruption'

describe('interruption rules', () => {
  it('interrupted while playing: resume when it ends', () => {
    const s = interruptionStarted(idleInterruption(), true, 0)
    expect(s).toMatchObject({ active: true, resume: true })
    expect(interruptionEnded(s)).toEqual({ state: idleInterruption(), resume: true })
  })
  it('interrupted while already paused: never resumes', () => {
    const s = interruptionStarted(idleInterruption(), false, 0)
    expect(interruptionEnded(s).resume).toBe(false)
  })
  it('a system pause just before "interrupted" counts as playing; an old one does not', () => {
    const recent = interruptionStarted(pausedBySystem(idleInterruption(), 1000), false, 1000 + SYSTEM_PAUSE_WINDOW_MS)
    expect(recent.resume).toBe(true)
    const old = interruptionStarted(pausedBySystem(idleInterruption(), 1000), false, 1001 + SYSTEM_PAUSE_WINDOW_MS)
    expect(old.resume).toBe(false)
  })
  it('a system pause during the interruption arms the resume', () => {
    const s = pausedBySystem(interruptionStarted(idleInterruption(), false, 0), 5)
    expect(s.resume).toBe(true)
  })
  it('the user acting during the interruption cancels the resume', () => {
    const s = intentChanged(interruptionStarted(idleInterruption(), true, 0))
    expect(s).toMatchObject({ active: true, resume: false })
    expect(interruptionEnded(s).resume).toBe(false)
  })
  it('user action just before "interrupted" cancels the earlier system pause', () => {
    const s = intentChanged(pausedBySystem(idleInterruption(), 0))
    expect(interruptionStarted(s, false, 1).resume).toBe(false)
  })
  it('repeated "interrupted" keeps the first verdict', () => {
    const first = interruptionStarted(idleInterruption(), true, 0)
    expect(interruptionStarted(first, false, 10)).toBe(first)
    const cancelled = intentChanged(first)
    expect(interruptionStarted(cancelled, true, 10).resume).toBe(false)
  })
  it('"ended" without a start, or twice, never resumes', () => {
    expect(interruptionEnded(idleInterruption()).resume).toBe(false)
    const once = interruptionEnded(interruptionStarted(idleInterruption(), true, 0))
    expect(interruptionEnded(once.state).resume).toBe(false)
  })
})
