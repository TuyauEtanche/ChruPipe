import { describe, expect, it } from 'vitest'
import { formatCount, formatSubscribers } from './format'

describe('formatCount', () => {
  it('shows thousands below a million instead of 0.7M', () => {
    expect(formatCount(759_123)).toBe('759K')
    expect(formatCount(75_912)).toBe('75.9K')
    expect(formatCount(7_591)).toBe('7.59K')
  })

  it('keeps three significant digits for millions and billions', () => {
    expect(formatCount(7_050_000)).toBe('7.05M')
    expect(formatCount(12_345_678)).toBe('12.3M')
    expect(formatCount(123_456_789)).toBe('123M')
    expect(formatCount(2_100_000_000)).toBe('2.1B')
  })

  it('cuts instead of rounding up', () => {
    expect(formatCount(999_999)).toBe('999K')
    expect(formatCount(1_999)).toBe('1.99K')
    expect(formatCount(9_999_999)).toBe('9.99M')
  })

  it('drops trailing zeros and shows small numbers exactly', () => {
    expect(formatCount(1_000)).toBe('1K')
    expect(formatCount(1_500_000)).toBe('1.5M')
    expect(formatCount(999)).toBe('999')
    expect(formatCount(0)).toBe('0')
  })

  it('returns nothing for unknown counts', () => {
    expect(formatCount(-1)).toBe('')
    expect(formatCount(NaN)).toBe('')
  })
})

describe('formatSubscribers', () => {
  it('adds the word, singular for one', () => {
    expect(formatSubscribers(759_123)).toBe('759K subscribers')
    expect(formatSubscribers(1)).toBe('1 subscriber')
    expect(formatSubscribers(-1)).toBe('')
    expect(formatSubscribers(undefined)).toBe('')
  })
})
