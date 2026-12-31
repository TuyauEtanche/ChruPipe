import { describe, expect, it } from 'vitest'
import { clampRate, effectiveRate, formatRate, kindOf, nextRate, skipTarget, REWIND_S, FORWARD_S } from './playbackKind'

describe('playback kind', () => {
  it('is music unless a track says podcast', () => {
    expect(kindOf(null)).toBe('music')
    expect(kindOf({})).toBe('music')
    expect(kindOf({ kind: 'music' })).toBe('music')
    expect(kindOf({ kind: 'podcast' })).toBe('podcast')
    expect(kindOf({ kind: 'bogus' as never })).toBe('music')
  })
})

describe('playback speed', () => {
  it('clamps to the supported range and fixes junk', () => {
    expect(clampRate(10)).toBe(3)
    expect(clampRate(0.1)).toBe(0.5)
    expect(clampRate(NaN)).toBe(1)
    expect(clampRate(-2)).toBe(1)
    expect(clampRate(1.5)).toBe(1.5)
  })
  it('never speeds up music', () => {
    expect(effectiveRate('music', 2)).toBe(1)
    expect(effectiveRate('podcast', 2)).toBe(2)
  })
  it('cycles through the list and wraps', () => {
    expect(nextRate(1)).toBe(1.25)
    expect(nextRate(2)).toBe(2.5)
    expect(nextRate(3)).toBe(0.5)
    expect(nextRate(1.1)).toBe(1.25)
  })
  it('formats', () => {
    expect(formatRate(1)).toBe('1×')
    expect(formatRate(1.25)).toBe('1.25×')
  })
})

describe('skip', () => {
  it('uses 15 s back and 30 s forward', () => {
    expect([REWIND_S, FORWARD_S]).toEqual([15, 30])
  })
  it('moves by the amount', () => {
    expect(skipTarget(100, -15, 600)).toBe(85)
    expect(skipTarget(100, 30, 600)).toBe(130)
  })
  it('stays inside the episode', () => {
    expect(skipTarget(5, -15, 600)).toBe(0)
    expect(skipTarget(590, 30, 600)).toBe(599.75)
  })
  it('without a known length only the start is bounded', () => {
    expect(skipTarget(10, 30, 0)).toBe(40)
    expect(skipTarget(10, -30, NaN)).toBe(0)
    expect(skipTarget(NaN, 30, 100)).toBe(30)
  })
})
