import { describe, expect, it } from 'vitest'
import { baseLanguage, languageName, pickByLanguage, ORIGINAL } from './languages'

describe('baseLanguage', () => {
  it('drops the region', () => {
    expect(baseLanguage('en-US')).toBe('en')
    expect(baseLanguage('pt_BR')).toBe('pt')
    expect(baseLanguage(null)).toBe('')
  })
})

describe('languageName', () => {
  it('names "original" and falls back to the code', () => {
    expect(languageName(ORIGINAL)).toBe('Original audio')
    expect(languageName('zz-not-real')).toBeTruthy()
  })
})

describe('pickByLanguage', () => {
  const tracks = [
    { lang: 'de', original: false },
    { lang: 'fr-FR', original: true },
    { lang: 'en-US', original: false },
  ]
  const pick = (prefs: string[]) => pickByLanguage(tracks, prefs, t => t.lang, t => t.original)

  it('takes the first preference that exists', () => {
    expect(pick(['ja', 'en', 'de'])?.lang).toBe('en-US')
  })
  it('"original" picks the original track', () => {
    expect(pick([ORIGINAL])?.lang).toBe('fr-FR')
  })
  it('returns undefined when nothing matches', () => {
    expect(pick(['ja'])).toBeUndefined()
  })
})
