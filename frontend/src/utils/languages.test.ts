import { describe, expect, it } from 'vitest'
import {
  baseLanguage, hlsAudioTrackKind, languageName, pickByLanguage, pickHlsAudioTrack, ORIGINAL,
} from './languages'
import type { HlsAudioTrackInfo } from './languages'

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

describe('pickHlsAudioTrack', () => {
  const track = (id: number, lang: string, name: string, extra: Partial<HlsAudioTrackInfo> = {}): HlsAudioTrackInfo =>
    ({ id, lang, name, default: false, autoselect: true, ...extra })

  it('French video: the original wins over an English dub marked DEFAULT', () => {
    const tracks = [
      track(0, 'en', 'English', { default: true, attrs: { 'YT-EXT-AUDIO-CONTENT-ID': 'en.3' } }),
      track(1, 'fr', 'French original', { attrs: { 'YT-EXT-AUDIO-CONTENT-ID': 'fr.4' } }),
      track(2, 'es', 'Spanish', { attrs: { 'YT-EXT-AUDIO-CONTENT-ID': 'es.3' } }),
    ]
    expect(pickHlsAudioTrack(tracks, [ORIGINAL])?.id).toBe(1)
  })

  it('English video: a foreign dub marked DEFAULT does not win', () => {
    const tracks = [
      track(0, 'fr', 'Français (France)', { default: true }),
      track(1, 'de', 'Deutsch'),
      track(2, 'en', 'English (United States) original'),
    ]
    expect(pickHlsAudioTrack(tracks, [ORIGINAL])?.id).toBe(2)
  })

  it('reads xtags, plain or base64', () => {
    const plain = track(0, 'en', 'x', { attrs: { 'YT-EXT-XTAGS': 'acont=dubbed-auto:lang=en' } })
    expect(hlsAudioTrackKind(plain)).toBe('dubbed')
    const encoded = track(1, 'fr', 'x', { attrs: { 'YT-EXT-XTAGS': btoa('acont=original:lang=fr') } })
    expect(hlsAudioTrackKind(encoded)).toBe('original')
  })

  it('a preferred language takes its original over audio description', () => {
    const tracks = [
      track(0, 'en', 'English descriptive', { attrs: { 'YT-EXT-AUDIO-CONTENT-ID': 'en.2' } }),
      track(1, 'en', 'English original', { attrs: { 'YT-EXT-AUDIO-CONTENT-ID': 'en.4' } }),
      track(2, 'fr', 'French', { attrs: { 'YT-EXT-AUDIO-CONTENT-ID': 'fr.3' } }),
    ]
    expect(pickHlsAudioTrack(tracks, ['en'])?.id).toBe(1)
    expect(pickHlsAudioTrack(tracks, ['fr'])?.id).toBe(2)
  })

  it('without any original tag, falls back to the default track', () => {
    const tracks = [track(0, 'de', 'Deutsch'), track(1, 'en', 'English', { default: true })]
    expect(pickHlsAudioTrack(tracks, [ORIGINAL])?.id).toBe(1)
    expect(pickHlsAudioTrack([track(5, 'en', 'English')], [ORIGINAL])?.id).toBe(5)
  })
})
