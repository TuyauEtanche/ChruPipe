/**
 * Home "Last 24 hours" / "Last 7 days" chips: filter the already-loaded videos by their
 * publication time. Windows are rolling, like YouTube's own filters:
 *   'today' = published in the last 24 hours, 'week' = in the last 7 days
 *   (the ids are internal; the visible labels below say what they mean).
 * A video with no usable timestamp (missing, not a number, zero/negative) is
 * never shown under a recency chip, since we can't tell it is recent. A time
 * more than 5 minutes in the future (clock skew allowance) is treated the same.
 */
import type { VideoModel } from '../../../types'

export type Recency = 'all' | 'today' | 'week'

const HOUR = 3_600_000
export const RECENCY_WINDOW_MS: Record<Exclude<Recency, 'all'>, number> = {
  today: 24 * HOUR,
  week: 7 * 24 * HOUR,
}
/** Visible chip text. Must describe the windows above exactly (checked in homeRecency.test.ts). */
export const RECENCY_LABELS: Record<Recency, string> = {
  all: 'All',
  today: 'Last 24 hours',
  week: 'Last 7 days',
}
export const RECENCY_ORDER: Recency[] = ['all', 'today', 'week']
export const FUTURE_SLACK_MS = 5 * 60_000

export function isWithin(video: Pick<VideoModel, 'uploadDateTimestamp'>, recency: Recency, now: number): boolean {
  if (recency === 'all') return true
  const t = video.uploadDateTimestamp
  if (typeof t !== 'number' || !Number.isFinite(t) || t <= 0) return false
  const age = now - t
  return age >= -FUTURE_SLACK_MS && age <= RECENCY_WINDOW_MS[recency]
}

export function filterByRecency<T extends Pick<VideoModel, 'uploadDateTimestamp'>>(videos: T[], recency: Recency, now: number): T[] {
  return recency === 'all' ? videos : videos.filter(v => isWithin(v, recency, now))
}
