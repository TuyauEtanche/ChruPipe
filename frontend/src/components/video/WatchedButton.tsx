/**
 * WatchedButton.tsx
 *
 * The eye button on video cards and list rows: marks a video as watched
 * (saves it to History as fully watched) or, if it's watched (80% or more,
 * see utils/watched.ts), marks it unwatched again (removes it from History,
 * including any saved resume position). Watched videos drop off the Home
 * page; partly watched ones stay, and the button can still mark them.
 *
 * Also exports WatchProgressBar, the red YouTube-style bar along the bottom
 * of a thumbnail showing how much of a video you've watched.
 */

import type { MouseEvent } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import clsx from 'clsx'
import { useAddToHistory, useDeleteHistory, useHistory } from '../../hooks'
import type { HistoryModel } from '../../types'
import { isWatched } from '../../utils/watched'

export interface WatchableVideo {
  id: string             // the video id History uses (YouTube id, or URL for other services)
  title: string
  uploader: string
  thumbnailUrl: string
  duration: number
  url?: string
  service?: string
}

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

export default function WatchedButton({ video, className }: { video: WatchableVideo; className?: string }) {
  const entry = useWatchedEntry(video.id)
  const add = useAddToHistory()
  const remove = useDeleteHistory()
  const busy = add.isPending || remove.isPending
  const watched = isWatched(entry, video.duration)

  const toggle = (event: MouseEvent) => {
    event.stopPropagation() // don't open the video
    event.preventDefault()
    if (busy) return
    if (entry && watched) {
      remove.mutate(entry.id)
    } else {
      add.mutate({
        videoId: video.id,
        title: video.title,
        uploader: video.uploader,
        thumbnailUrl: video.thumbnailUrl,
        duration: video.duration > 0 ? video.duration : entry?.duration ?? 0,
        watchedSeconds: Math.max(0, video.duration > 0 ? video.duration : entry?.duration ?? 0),
        service: video.service,
        url: video.url,
      })
    }
  }

  const label = watched ? 'Mark as unwatched' : 'Mark as watched'
  return (
    <button
      type="button"
      onClick={toggle}
      title={label}
      aria-label={`${label}: ${video.title}`}
      aria-pressed={watched}
      className={clsx(
        'p-1.5 rounded-lg transition-colors hover:bg-neutral-700',
        watched ? 'text-red-400' : 'text-neutral-500 hover:text-primary',
        busy && 'opacity-50',
        className,
      )}
    >
      {watched ? <EyeOff size={16} /> : <Eye size={16} />}
    </button>
  )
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
