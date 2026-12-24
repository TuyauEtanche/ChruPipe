/**
 * WatchedButton.tsx
 *
 * What cards and menus need to show "watched": the History entry of a video, and WatchProgressBar, the red
 * YouTube-style bar along the bottom of a thumbnail. (The eye button that lived here is now in the ⋮ menu.)
 */

import { useHistory } from '../../hooks'
import type { HistoryModel } from '../../types'

// One lookup table per History response, shared by every card on the page
const lookupCache = new WeakMap<HistoryModel[], Map<string, HistoryModel>>()

function lookup(history: HistoryModel[] | undefined): Map<string, HistoryModel> | undefined {
  if (!history) return undefined
  let map = lookupCache.get(history)
  if (!map) {
    map = new Map(history.map(h => [h.videoId, h]))
    lookupCache.set(history, map)
  }
  return map
}

/** The History entry for a video, if you've watched (or marked) it */
export function useWatchedEntry(videoId: string): HistoryModel | undefined {
  const { data } = useHistory()
  return lookup(data)?.get(videoId)
}

/** Red bar along the bottom of a thumbnail showing watch progress */
export function WatchProgressBar({ videoId, duration }: { videoId: string; duration: number }) {
  const entry = useWatchedEntry(videoId)
  if (!entry) return null
  const total = duration > 0 ? duration : entry.duration
  // Unknown length, or marked as watched → show it as fully watched
  const fraction = total > 0 ? Math.min(1, entry.watchedSeconds / total) : 1
  if (fraction <= 0 && total > 0) return null
  return (
    <div className="absolute inset-x-0 bottom-0 h-1 bg-neutral-500/60" aria-hidden="true">
      <div className="h-full bg-red-600" style={{ width: `${Math.max(fraction, 0.02) * 100}%` }} />
    </div>
  )
}
