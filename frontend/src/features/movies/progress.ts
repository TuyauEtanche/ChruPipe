/** How far into something you are, in words */
import type { HistoryModel } from '../../types'
import { resumePosition } from '../../hooks/useWatchProgress'

/** 55:12, or 1:02:09 */
export function clock(seconds: number): string {
  const s = Math.floor(seconds)
  const two = (n: number) => String(n).padStart(2, '0')
  const hours = Math.floor(s / 3600)
  return hours ? `${hours}:${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`
}

/** "41 min left", "Watched", or nothing */
export function seenNote(entry: Pick<HistoryModel, 'watchedSeconds' | 'duration'> | undefined): string {
  if (!entry || entry.watchedSeconds <= 10 || entry.duration <= 0) return ''
  if (resumePosition(entry, entry.duration) === null) return 'Watched'
  return `${Math.max(1, Math.round((entry.duration - entry.watchedSeconds) / 60))} min left`
}
