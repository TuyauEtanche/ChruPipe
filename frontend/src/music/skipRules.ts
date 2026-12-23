/**
 * Which SponsorBlock segments to skip, per kind of playback. Pure, so the
 * music player, the saved-video player and the downloader share one rule.
 * Unit tested in skipRules.test.ts.
 */
import type { SponsorCategory } from '../store/useAppStore'
import type { StoredSegment } from '../offline/types'

export type SkipKind = 'song' | 'podcast' | 'video'

export interface SkipPrefs {
  sponsorBlockEnabled: boolean
  sponsorBlockCategories: SponsorCategory[]
  musicSkipNonMusic: boolean
}

/** Categories to skip for this kind of playback (empty: skip nothing) */
export function skipCategories(kind: SkipKind, prefs: SkipPrefs): SponsorCategory[] {
  if (kind === 'song') return prefs.musicSkipNonMusic ? ['music_offtopic'] : []
  // Episodes and saved videos follow the Watch page's SponsorBlock settings
  return prefs.sponsorBlockEnabled ? prefs.sponsorBlockCategories : []
}

/** The time ranges (seconds) to jump over, from segments saved or fetched */
export function sponsorSkips(
  kind: SkipKind,
  prefs: SkipPrefs,
  segments: readonly StoredSegment[],
): { start: number; end: number }[] {
  const wanted = skipCategories(kind, prefs)
  if (wanted.length === 0) return []
  return segments
    .filter(s => wanted.includes(s.category) && Number.isFinite(s.start) && Number.isFinite(s.end) && s.end > s.start)
    .map(s => ({ start: s.start, end: s.end }))
}
