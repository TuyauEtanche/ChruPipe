/**
 * languages.ts
 *
 * Preferred-language helpers for audio tracks and subtitles. Preferences are
 * ordered lists of language codes, e.g. ['en', 'fr']: the first one available
 * wins, the rest are fallbacks. 'original' means "the video's original audio".
 */

export const ORIGINAL = 'original'

/** Languages offered in Settings (any code works; these are the common ones) */
export const COMMON_LANGUAGES = [
  'en', 'fr', 'es', 'de', 'it', 'pt', 'nl', 'sv', 'no', 'da', 'fi', 'pl', 'cs',
  'ru', 'uk', 'tr', 'ar', 'he', 'hi', 'bn', 'id', 'vi', 'th', 'ja', 'ko', 'zh',
]

/** "en-US" → "en" */
export const baseLanguage = (tag?: string | null) => (tag ?? '').toLowerCase().split(/[-_]/)[0]

let displayNames: Intl.DisplayNames | null = null
try {
  displayNames = new Intl.DisplayNames(undefined, { type: 'language' })
} catch {
  displayNames = null
}

/** Human-readable name for a language code, in the browser's language */
export function languageName(code: string): string {
  if (code === ORIGINAL) return 'Original audio'
  try {
    const name = displayNames?.of(code)
    if (name && name !== code) return name.charAt(0).toUpperCase() + name.slice(1)
  } catch { /* invalid code */ }
  return code
}

/**
 * Returns the first item matching the preference list, trying each preferred
 * language in order. `isOriginal` decides what the 'original' entry matches.
 */
export function pickByLanguage<T>(
  items: T[],
  preferences: string[],
  languageOf: (item: T) => string | null | undefined,
  isOriginal: (item: T) => boolean,
): T | undefined {
  for (const preference of preferences) {
    const match = preference === ORIGINAL
      ? items.find(isOriginal)
      : items.find(item => baseLanguage(languageOf(item)) === baseLanguage(preference))
    if (match) return match
  }
  return undefined
}

/** The parts of an HLS audio track (hls.js MediaPlaylist) used to pick one */
export interface HlsAudioTrackInfo {
  id: number
  name: string
  lang?: string
  default: boolean
  autoselect?: boolean
  /** Raw EXT-X-MEDIA attributes, e.g. YouTube's YT-EXT-AUDIO-CONTENT-ID="fr.4" */
  attrs?: Record<string, unknown>
}

export type AudioTrackKind = 'original' | 'dubbed' | 'descriptive' | 'unknown'

const attr = (track: HlsAudioTrackInfo, key: string) => {
  const value = track.attrs?.[key]
  return typeof value === 'string' ? value : ''
}

/**
 * What kind of audio track this is, from YouTube's own tags when present:
 * YT-EXT-AUDIO-CONTENT-ID ends in ".4" for the original and ".3" for a dub
 * (".2" is audio description), and xtags carry "acont=original|dubbed...".
 * Falls back to the track name ("English original", "French (dubbed)").
 */
export function hlsAudioTrackKind(track: HlsAudioTrackInfo): AudioTrackKind {
  const xtags = decodeXtags(attr(track, 'YT-EXT-XTAGS'))
  const acont = xtags.match(/acont[^a-z0-9]{1,3}([a-z-]+)/i)?.[1]?.toLowerCase()
  if (acont) {
    if (acont === 'original') return 'original'
    if (acont.startsWith('dubbed')) return 'dubbed'
    if (acont === 'descriptive') return 'descriptive'
  }
  const contentId = attr(track, 'YT-EXT-AUDIO-CONTENT-ID').match(/\.(\d+)$/)?.[1]
  if (contentId === '4') return 'original'
  if (contentId === '3' || contentId === '10') return 'dubbed'
  if (contentId === '2') return 'descriptive'
  const name = track.name.toLowerCase()
  if (/descript/.test(name)) return 'descriptive'
  if (/dub|doubl|doblad|synchron|auto-?translat/.test(name)) return 'dubbed'
  if (/origin/.test(name)) return 'original'
  return 'unknown'
}

/** xtags are sometimes plain ("acont=original:lang=fr"), sometimes base64 protobuf */
function decodeXtags(value: string): string {
  if (!value || value.includes('=') && /acont|lang/i.test(value)) return value
  try {
    return typeof atob === 'function' ? atob(value.replace(/-/g, '+').replace(/_/g, '/')) : value
  } catch {
    return value
  }
}

/**
 * Picks the HLS audio track for the preferred languages (from Settings), then
 * the original. Tracks YouTube clearly marks as original always win over the
 * playlist's DEFAULT flag: YouTube sets DEFAULT on a dub that matches the
 * server's language or region, which made French videos play the English
 * dub. The default track is only a last resort when nothing says "original".
 */
export function pickHlsAudioTrack<T extends HlsAudioTrackInfo>(
  tracks: T[],
  preferences: string[],
): T | undefined {
  if (tracks.length === 0) return undefined
  const kinds = new Map(tracks.map(t => [t, hlsAudioTrackKind(t)]))
  const rank = (t: T) => ({ original: 0, unknown: 1, dubbed: 2, descriptive: 3 })[kinds.get(t)!]
  // Same language twice (original + audio description)? The original first.
  const ordered = [...tracks].sort((a, b) => rank(a) - rank(b))
  const hasMarkedOriginal = tracks.some(t => kinds.get(t) === 'original')
  const defaultTrack = tracks.find(t => t.default && t.autoselect)
    ?? tracks.find(t => t.default)
  const isOriginal = (t: T) => hasMarkedOriginal
    ? kinds.get(t) === 'original'
    : t === defaultTrack && kinds.get(t) === 'unknown'
  return pickByLanguage(
    ordered.filter(t => kinds.get(t) !== 'descriptive'),
    [...preferences, ORIGINAL],
    t => t.lang,
    isOriginal,
  ) ?? ordered.find(t => kinds.get(t) === 'unknown' && t === defaultTrack)
    ?? ordered.find(t => kinds.get(t) !== 'descriptive')
    ?? tracks[0]
}
