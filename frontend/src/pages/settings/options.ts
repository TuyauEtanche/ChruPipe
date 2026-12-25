/** Choices offered by the settings pages */
import { SONG_QUALITY_INFO } from '../../offline/helpers'
import type { SongQuality } from '../../offline/types'
import type { SponsorCategory } from '../../store/useAppStore'

/** All available SponsorBlock categories in display order */
export const ALL_CATEGORIES: SponsorCategory[] = [
  'sponsor',
  'selfpromo',
  'interaction',
  'intro',
  'outro',
  'preview',
  'music_offtopic',
  'filler',
]

/** Available playback speeds */
export const PLAYBACK_SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]

/** The countries YouTube offers: YoutubeService.SUPPORTED_COUNTRIES in NewPipeExtractor v0.27.1 */
const COUNTRY_CODES = `
  DZ AR AU AT AZ BH BD BY BE BO BA BR BG KH CA CL CO CR HR CY CZ DK DO EC EG SV EE FI FR GE DE GH GR GT HN HK HU
  IS IN ID IQ IE IL IT JM JP JO KZ KE KW LA LV LB LY LI LT LU MY MT MX ME MA NP NL NZ NI NG MK NO OM PK PA PG PY PE
  PH PL PT PR QA RO RU SA SN RS SG SK SI ZA KR ES LK SE CH TW TZ TH TN TR UG UA AE GB US UY VE VN YE ZW
`.trim().split(/\s+/)

const regionNames = new Intl.DisplayNames(['en'], { type: 'region' })

function countryName(code: string): string {
  try {
    return regionNames.of(code) ?? code
  } catch {
    return code   // not a country code at all
  }
}

const COUNTRY_OPTIONS = COUNTRY_CODES
  .map(code => ({ value: code, label: countryName(code) }))
  .sort((a, b) => a.label.localeCompare(b.label, 'en'))

/** The list, plus the saved code when it isn't in it, so it never shows as another country */
export const countryOptions = (saved: string) => COUNTRY_CODES.includes(saved)
  ? COUNTRY_OPTIONS
  : [...COUNTRY_OPTIONS, { value: saved, label: countryName(saved) }]

/** Common quality options */
export const QUALITY_OPTIONS = ['auto', '2160p', '1440p', '1080p', '720p', '480p', '360p', '240p', '144p']

export const SONG_QUALITY_OPTIONS = (['normal', 'saver'] as SongQuality[])
  .map(q => ({ value: q, label: `${SONG_QUALITY_INFO[q].name} · ${SONG_QUALITY_INFO[q].kbps} kbps` }))
