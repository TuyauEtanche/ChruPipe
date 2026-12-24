import { describe, expect, it } from 'vitest'
import { skipCategories, sponsorSkips, type SkipPrefs } from './skipRules'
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
    expect(sponsorSkips('podcast', prefs(), segs)).toEqual([{ start: 10, end: 40 }, { start: 90, end: 95 }])
    expect(sponsorSkips('podcast', prefs({ sponsorBlockEnabled: false }), segs)).toEqual([])
    expect(sponsorSkips('podcast', prefs({ sponsorBlockCategories: ['intro'] }), segs)).toEqual([{ start: 50, end: 60 }])
  })

  it('video: same as the Watch page', () => {
    expect(sponsorSkips('video', prefs(), segs)).toEqual(sponsorSkips('podcast', prefs(), segs))
    expect(sponsorSkips('video', prefs({ sponsorBlockEnabled: false }), segs)).toEqual([])
  })

  it('song: only non-music parts, only when that setting is on, whatever SponsorBlock says', () => {
    expect(sponsorSkips('song', prefs({ musicSkipNonMusic: true }), segs)).toEqual([{ start: 70, end: 80 }])
    expect(sponsorSkips('song', prefs({ musicSkipNonMusic: false }), segs)).toEqual([])
    expect(sponsorSkips('song', prefs({ musicSkipNonMusic: true, sponsorBlockEnabled: false }), segs)).toEqual([{ start: 70, end: 80 }])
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
