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

/** A stretch the player jumps over, with the kinds of thing in it */
export interface SkipRange {
  start: number
  end: number
  categories: SponsorCategory[]
  /** The listener chose to hear it (Undo) */
  allowed: boolean
}

/** Ranges that overlap or are less than a second apart become one: one stop, one jump, nothing counted twice */
export function mergeSkips(ranges: readonly { start: number; end: number; category: SponsorCategory }[]): SkipRange[] {
  const merged: SkipRange[] = []
  for (const r of [...ranges].sort((a, b) => a.start - b.start)) {
    const last = merged[merged.length - 1]
    if (last && r.start - last.end < 1) {
      last.end = Math.max(last.end, r.end)
      if (!last.categories.includes(r.category)) last.categories.push(r.category)
    } else merged.push({ start: r.start, end: r.end, categories: [r.category], allowed: false })
  }
  return merged
}

/**
 * Where a jump back should land: inside a part that will be skipped, the rest of the jump is carried to before it,
 * or the skip would only throw playback forward again. Never below 0.
 */
export function backTarget(target: number, ranges: readonly SkipRange[]): number {
  let at = target
  for (let i = ranges.length - 1; i >= 0; i--) {
    const r = ranges[i]
    if (!r.allowed && at >= r.start && at < r.end) at = r.start - (r.end - at)
  }
  return Math.max(0, at)
}

const WHAT: Record<SponsorCategory, string> = {
  sponsor: 'an ad', selfpromo: 'self-promotion', interaction: 'a reminder', intro: 'an intro', outro: 'an outro',
  preview: 'a preview', music_offtopic: 'a part without music', filler: 'filler',
}

/** "45 s", "2 min" */
export function skipLength(seconds: number): string {
  return seconds < 60 ? `${Math.round(seconds)} s` : `${Math.round(seconds / 60)} min`
}

export function skippedText(categories: readonly SponsorCategory[], seconds: number): string {
  return categories.length === 1 ? `Skipped ${WHAT[categories[0]]} (${skipLength(seconds)})` : `Skipped ${skipLength(seconds)}`
}

/** "Skips 2 ads, 3 min" under the seek bar; null when there is nothing left to skip */
export function skipSummary(ranges: readonly SkipRange[], total: number): string | null {
  const left = ranges.filter(r => !r.allowed && (total <= 0 || r.start < total))
  if (left.length === 0) return null
  const seconds = left.reduce((sum, r) => sum + (total > 0 ? Math.min(r.end, total) : r.end) - r.start, 0)
  const word = left.every(r => r.categories.length === 1 && r.categories[0] === 'sponsor') ? 'ad' : 'part'
  return `Skips ${left.length} ${word}${left.length === 1 ? '' : 's'}, ${skipLength(seconds)}`
}

const AMBER = 'rgb(245 158 11)'
const AMBER_DIM = 'rgb(245 158 11 / 0.35)'

/** The marks as a layer of the seek bar's own background (index.css, --marks), so they never cover the thumb or catch a touch */
export function skipMarks(ranges: readonly SkipRange[], total: number): string | undefined {
  if (total <= 0) return undefined
  const percent = (seconds: number) => `${Number(((Math.min(Math.max(seconds, 0), total) / total) * 100).toFixed(3))}%`
  const stops = ranges.filter(r => r.start < total && r.end > 0).flatMap(r => {
    const from = percent(r.start)
    // At least 2 px wide, and still inside the bar at its very end
    const left = `min(${from}, calc(100% - 2px))`
    const right = `max(${percent(r.end)}, calc(${from} + 2px))`
    const color = r.allowed ? AMBER_DIM : AMBER
    return [`transparent ${left}`, `${color} ${left}`, `${color} ${right}`, `transparent ${right}`]
  })
  return stops.length ? `linear-gradient(to right, ${stops.join(', ')})` : undefined
}

/** The time ranges (seconds) to jump over, from segments saved or fetched */
export function sponsorSkips(
  kind: SkipKind,
  prefs: SkipPrefs,
  segments: readonly StoredSegment[],
): { start: number; end: number; category: SponsorCategory }[] {
  const wanted = skipCategories(kind, prefs)
  if (wanted.length === 0) return []
  return segments
    .filter(s => wanted.includes(s.category) && Number.isFinite(s.start) && Number.isFinite(s.end) && s.end > s.start)
    .map(s => ({ start: s.start, end: s.end, category: s.category as SponsorCategory }))
}
