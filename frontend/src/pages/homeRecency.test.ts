import { describe, expect, it } from 'vitest'
import { filterByRecency, isWithin, RECENCY_LABELS, RECENCY_ORDER, RECENCY_WINDOW_MS } from './homeRecency'

const NOW = Date.UTC(2026, 11, 9, 12, 0, 0)
const H = 3_600_000
const v = (hoursAgo: number | null | undefined) => ({ uploadDateTimestamp: hoursAgo == null ? hoursAgo : NOW - hoursAgo * H })

describe('recency windows', () => {
  it('today is the last 24 hours, edges included', () => {
    expect(isWithin(v(0), 'today', NOW)).toBe(true)
    expect(isWithin(v(23.99), 'today', NOW)).toBe(true)
    expect(isWithin(v(24), 'today', NOW)).toBe(true)
    expect(isWithin(v(24.01), 'today', NOW)).toBe(false)
  })

  it('this week is the last 7 days, edges included, and contains today', () => {
    expect(isWithin(v(24.01), 'week', NOW)).toBe(true)
    expect(isWithin(v(168), 'week', NOW)).toBe(true)
    expect(isWithin(v(168.01), 'week', NOW)).toBe(false)
    expect(isWithin(v(1), 'week', NOW)).toBe(true)
  })

  it('missing or invalid timestamps never count as recent', () => {
    for (const bad of [null, undefined]) expect(isWithin(v(bad), 'week', NOW)).toBe(false)
    for (const t of [0, -5, NaN, Infinity, '123' as unknown as number]) {
      expect(isWithin({ uploadDateTimestamp: t }, 'week', NOW)).toBe(false)
    }
  })

  it('a time in the future is refused beyond a small clock skew', () => {
    expect(isWithin({ uploadDateTimestamp: NOW + 60_000 }, 'today', NOW)).toBe(true)
    expect(isWithin({ uploadDateTimestamp: NOW + 10 * 60_000 }, 'today', NOW)).toBe(false)
    expect(isWithin({ uploadDateTimestamp: NOW + 30 * 24 * H }, 'week', NOW)).toBe(false)
  })

  it('"all" keeps everything, even without a timestamp, and returns the same list', () => {
    const list = [v(1), v(null), v(1000)]
    expect(filterByRecency(list, 'all', NOW)).toBe(list)
    expect(filterByRecency(list, 'today', NOW)).toEqual([list[0]])
    expect(filterByRecency(list, 'week', NOW)).toEqual([list[0]])
  })
})

describe('visible labels', () => {
  it('say exactly what the windows are', () => {
    expect(RECENCY_LABELS.today).toBe('Last 24 hours')
    expect(RECENCY_LABELS.week).toBe('Last 7 days')
    expect(RECENCY_WINDOW_MS.today).toBe(24 * 3_600_000)
    expect(RECENCY_WINDOW_MS.week).toBe(7 * 24 * 3_600_000)
    // The number in each label equals the window: 24 hours, 7 days
    expect(RECENCY_WINDOW_MS.today / 3_600_000).toBe(Number(/\d+/.exec(RECENCY_LABELS.today)![0]))
    expect(RECENCY_WINDOW_MS.week / (24 * 3_600_000)).toBe(Number(/\d+/.exec(RECENCY_LABELS.week)![0]))
  })

  it('never use calendar wording, since the windows are rolling', () => {
    for (const label of Object.values(RECENCY_LABELS)) expect(label).not.toMatch(/today|this week|yesterday/i)
  })

  it('offer All first and every filter exactly once', () => {
    expect(RECENCY_ORDER).toEqual(['all', 'today', 'week'])
  })
})
