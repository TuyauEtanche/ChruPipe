import { describe, expect, it } from 'vitest'
import { formatRelativeTime } from './time'

describe('formatRelativeTime', () => {
  const now = Date.UTC(2026, 10, 29, 12, 0, 0)
  it('says "just now" for very recent times', () => {
    expect(formatRelativeTime(new Date(now - 20_000), now)).toBe('just now')
  })
  it('uses the largest fitting unit', () => {
    expect(formatRelativeTime(new Date(now - 3 * 24 * 3600_000), now)).toMatch(/3 days ago/)
    expect(formatRelativeTime(new Date(now - 5 * 60_000), now)).toMatch(/5 minutes ago/)
  })
})
