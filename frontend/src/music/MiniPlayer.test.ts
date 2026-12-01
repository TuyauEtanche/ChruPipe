import { describe, expect, it } from 'vitest'
import { progressPercent } from './MiniPlayer'

describe('mini player progress line', () => {
  it('shows how far through the song', () => {
    expect(progressPercent(30, 120)).toBe(25)
  })
  it('stays empty before the length is known', () => {
    expect(progressPercent(30, 0)).toBe(0)
    expect(progressPercent(30, NaN)).toBe(0)
    expect(progressPercent(NaN, 120)).toBe(0)
  })
  it('never runs past the end', () => {
    expect(progressPercent(130, 120)).toBe(100)
  })
})
