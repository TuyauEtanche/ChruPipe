import { describe, expect, it } from 'vitest'
import { backTarget, mergeSkips, skipCategories, skipMarks, skippedText, skipSummary, sponsorSkips, type SkipPrefs, type SkipRange } from './skipRules'
import type { StoredSegment } from '../offline/types'

const prefs = (over: Partial<SkipPrefs> = {}): SkipPrefs => ({
  sponsorBlockEnabled: true,
  sponsorBlockCategories: ['sponsor', 'selfpromo'],
  musicSkipNonMusic: false,
  ...over,
})

const segs: StoredSegment[] = [
  { start: 10, end: 40, category: 'sponsor' },
  { start: 50, end: 60, category: 'intro' },
  { start: 70, end: 80, category: 'music_offtopic' },
  { start: 90, end: 95, category: 'selfpromo' },
]

describe('sponsorSkips', () => {
  it('podcast: the user categories, only when SponsorBlock is on', () => {
    expect(sponsorSkips('podcast', prefs(), segs)).toEqual([{ start: 10, end: 40, category: 'sponsor' }, { start: 90, end: 95, category: 'selfpromo' }])
    expect(sponsorSkips('podcast', prefs({ sponsorBlockEnabled: false }), segs)).toEqual([])
    expect(sponsorSkips('podcast', prefs({ sponsorBlockCategories: ['intro'] }), segs)).toEqual([{ start: 50, end: 60, category: 'intro' }])
  })

  it('video: same as the Watch page', () => {
    expect(sponsorSkips('video', prefs(), segs)).toEqual(sponsorSkips('podcast', prefs(), segs))
    expect(sponsorSkips('video', prefs({ sponsorBlockEnabled: false }), segs)).toEqual([])
  })

  it('song: only non-music parts, only when that setting is on, whatever SponsorBlock says', () => {
    expect(sponsorSkips('song', prefs({ musicSkipNonMusic: true }), segs)).toEqual([{ start: 70, end: 80, category: 'music_offtopic' }])
    expect(sponsorSkips('song', prefs({ musicSkipNonMusic: false }), segs)).toEqual([])
    expect(sponsorSkips('song', prefs({ musicSkipNonMusic: true, sponsorBlockEnabled: false }), segs)).toEqual([{ start: 70, end: 80, category: 'music_offtopic' }])
  })

  it('ignores broken segments', () => {
    const bad: StoredSegment[] = [{ start: 5, end: 5, category: 'sponsor' }, { start: NaN, end: 9, category: 'sponsor' }]
    expect(sponsorSkips('podcast', prefs(), bad)).toEqual([])
  })

  it('skipCategories says what to fetch online', () => {
    expect(skipCategories('song', prefs())).toEqual([])
    expect(skipCategories('song', prefs({ musicSkipNonMusic: true }))).toEqual(['music_offtopic'])
    expect(skipCategories('podcast', prefs())).toEqual(['sponsor', 'selfpromo'])
  })
})

describe('one range per stop (#153 step 6)', () => {
  const r = (start: number, end: number, category: 'sponsor' | 'intro' = 'sponsor') => ({ start, end, category })
  it('merges overlapping and nearly touching ranges, in any order, keeping every kind', () => {
    expect(mergeSkips([r(100, 130), r(10, 20), r(15, 30, 'intro'), r(30.5, 40)])).toEqual([
      { start: 10, end: 40, categories: ['sponsor', 'intro'], allowed: false },
      { start: 100, end: 130, categories: ['sponsor'], allowed: false },
    ])
    expect(mergeSkips([r(10, 20), r(21, 30)])).toHaveLength(2)
  })
})

const range = (start: number, end: number, more: Partial<SkipRange> = {}): SkipRange => ({ start, end, categories: ['sponsor'], allowed: false, ...more })

describe('back 15 near a skipped part', () => {
  it('carries the rest of the jump to before it', () => {
    expect(backTarget(165 - 15, [range(100, 160)])).toBe(90)
    expect(backTarget(150, [range(100, 160, { allowed: true })])).toBe(150)
    expect(backTarget(170, [range(100, 160)])).toBe(170)
  })
  it('passes two ranges close together, and stops at 0', () => {
    expect(backTarget(150, [range(60, 95), range(100, 160)])).toBe(55)
    expect(backTarget(5, [range(0, 30)])).toBe(0)
  })
})

describe('what the player says about skipped parts', () => {
  it('words the message by kind and length', () => {
    expect(skippedText(['sponsor'], 120)).toBe('Skipped an ad (2 min)')
    expect(skippedText(['selfpromo'], 45)).toBe('Skipped self-promotion (45 s)')
    expect(skippedText(['music_offtopic'], 10)).toBe('Skipped a part without music (10 s)')
    expect(skippedText(['sponsor', 'intro'], 120)).toBe('Skipped 2 min')
  })
  it('counts what is left to skip', () => {
    expect(skipSummary([range(0, 60), range(200, 320)], 3600)).toBe('Skips 2 ads, 3 min')
    expect(skipSummary([range(0, 60), range(200, 320, { categories: ['intro'] })], 3600)).toBe('Skips 2 parts, 3 min')
    expect(skipSummary([range(0, 45), range(200, 320, { allowed: true })], 3600)).toBe('Skips 1 ad, 45 s')
    expect(skipSummary([range(0, 45, { allowed: true })], 3600)).toBeNull()
    expect(skipSummary([range(4000, 4100)], 3600)).toBeNull()
    expect(skipSummary([], 3600)).toBeNull()
  })
  it('draws a mark per range, clipped to the bar, dimmed once allowed', () => {
    expect(skipMarks([], 100)).toBeUndefined()
    expect(skipMarks([range(120, 130)], 100)).toBeUndefined()
    const marks = skipMarks([range(0, 10), range(90, 140, { allowed: true })], 100)!
    expect(marks).toContain('rgb(245 158 11) min(0%, calc(100% - 2px))')
    expect(marks).toContain('rgb(245 158 11 / 0.35) max(100%, calc(90% + 2px))')
    expect(marks).not.toContain('140')
  })
})
