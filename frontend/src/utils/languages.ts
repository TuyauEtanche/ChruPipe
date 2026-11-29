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
