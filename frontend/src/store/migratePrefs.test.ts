import { describe, expect, it } from 'vitest'
import { migratePrefs } from './useAppStore'

describe('migratePrefs', () => {
  it('turns on the 2.4 defaults for existing profiles', () => {
    const s = migratePrefs({ hideShorts: false, sponsorBlockEnabled: false, sponsorBlockCategories: ['sponsor'], theme: 'light' }, 1) as unknown as Record<string, unknown>
    expect(s.hideShorts).toBe(true)
    expect(s.sponsorBlockEnabled).toBe(true)
    expect(s.sponsorBlockCategories).toEqual(['sponsor', 'selfpromo', 'interaction'])
    expect(s.theme).toBe('light') // other settings untouched
  })
  it('keeps extra categories someone chose', () => {
    const s = migratePrefs({ sponsorBlockCategories: ['intro', 'sponsor'] }, 1) as unknown as Record<string, unknown>
    expect(s.sponsorBlockCategories).toEqual(['intro', 'sponsor', 'selfpromo', 'interaction'])
  })
  it('runs only once', () => {
    const s = migratePrefs({ hideShorts: false, sponsorBlockEnabled: false, sponsorBlockCategories: [] }, 2) as unknown as Record<string, unknown>
    expect(s.hideShorts).toBe(false)
    expect(s.sponsorBlockEnabled).toBe(false)
    expect(s.sponsorBlockCategories).toEqual([])
  })
  it('still upgrades the old subtitle setting', () => {
    const s = migratePrefs({ preferredSubtitleLang: 'fr' }, 0) as unknown as Record<string, unknown>
    expect(s.subtitleLanguages).toEqual(['fr'])
    expect(s.preferredSubtitleLang).toBeUndefined()
  })
})
