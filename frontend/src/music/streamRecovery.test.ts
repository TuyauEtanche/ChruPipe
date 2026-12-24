import { describe, expect, it } from 'vitest'
import {
  freshRecovery, HEALTHY_AFTER_S, MAX_RECOVERY_ATTEMPTS, recordFailure, recovered, retryDelayMs,
} from './streamRecovery'

describe('stream recovery', () => {
  it('backs off 1, 2, 4, 8 s and caps at 15 s', () => {
    expect([1, 2, 3, 4, 5, 6].map(retryDelayMs)).toEqual([1000, 2000, 4000, 8000, 15000, 15000])
    expect(retryDelayMs(0)).toBe(1000)
  })
  it('gives up after the attempts are used', () => {
    let s = freshRecovery()
    for (let i = 0; i < MAX_RECOVERY_ATTEMPTS; i++) {
      const r = recordFailure(s, 100)
      expect(r.giveUp).toBe(false)
      s = r.state
    }
    expect(recordFailure(s, 100).giveUp).toBe(true)
  })
  it('forgets failures once playback moved on', () => {
    const s = recordFailure(freshRecovery(), 100).state
    expect(recovered(s, 100 + HEALTHY_AFTER_S - 1)).toBe(false)
    expect(recovered(s, 100 + HEALTHY_AFTER_S)).toBe(true)
    expect(recovered(freshRecovery(), 9999)).toBe(false)
  })
  it('junk positions count as 0', () => {
    expect(recordFailure(freshRecovery(), NaN).state.failedAt).toBe(0)
  })
})
