/**
 * Buttons that save music and videos on the phone:
 * - SaveAllButton: a whole album, playlist, liked songs or artist's top songs
 * - SaveVideoButton: a video, at 720p or 480p (smaller)
 */
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowDownToLine, CircleArrowDown, Loader, Smartphone } from 'lucide-react'
import type { MusicTrack } from '../types'
import { offlineKey, isActive, listKey, type OfflineList, type VideoQuality, type OfflineItem } from './types'
import { useOfflineStore, useSaved } from './useOfflineStore'
import { removeList, saveList, saveVideo } from './downloader'
import { copyProgress, countOf, serverProgress } from './helpers'

/** How many of these songs are on the phone, and how many on their way */
export function useSavedCount(tracks: MusicTrack[]) {
  // A string, so the screen only redraws when a count changes
  const counts = useOfflineStore(s => {
    let done = 0
    let active = 0
    if (s.owner != null) {
      for (const t of tracks) {
        const item = s.items[offlineKey(s.owner, 'song', t.id)]
        if (item?.status === 'done') done++
        else if (item && isActive(item.status)) active++
      }
    }
    return `${done}/${active}`
  })
  const [done, active] = counts.split('/').map(Number)
  return { done, active }
}

const roundButton = 'rounded-full bg-neutral-800 p-2.5 text-neutral-200 hover:bg-neutral-700 disabled:opacity-50'

export function SaveAllButton({ tracks, list }: { tracks: MusicTrack[]; list: Pick<OfflineList, 'id' | 'label' | 'title'> }) {
  const { done, active } = useSavedCount(tracks)
  const saved = useOfflineStore(s => (s.owner == null ? undefined : s.lists[listKey(s.owner, list.id)]))
  if (tracks.length === 0) return null

  if (active > 0) {
    return (
      <span className={`${roundButton} flex items-center gap-1.5 px-3 text-xs`} role="status"
        aria-label={`Downloading to this device: ${done} of ${tracks.length}`}>
        <Loader size={16} className="animate-spin" /> {done}/{tracks.length}
      </span>
    )
  }
  if (done === tracks.length && saved) {
    return (
      <button type="button" aria-label={`On this device. Tap to remove ${list.title} from this device`} title="On this device"
        className={roundButton}
        onClick={() => {
          if (!window.confirm(`Remove "${list.title}" from this device? Songs you saved on their own, or that are in another saved list, stay.`)) return
          void removeList(saved.key)
        }}>
        <CircleArrowDown size={20} className="text-green-500" />
      </button>
    )
  }
  const missing = tracks.length - done
  return (
    <button type="button" className={roundButton}
      aria-label={done > 0 && missing > 0 ? `Download the other ${countOf(missing, 'song')} to this device` : 'Download to this device'}
      title="Download to this device"
      onClick={() => { void saveList(list, tracks) }}>
      <ArrowDownToLine size={20} />
    </button>
  )
}

interface VideoInfo {
  id: string
  title: string
  uploader: string
  duration: number
  thumbnailUrl: string
}

/** Where a video on its way to this device has got to */
export function activeLabel(saved: OfflineItem): string {
  const server = serverProgress(saved)
  return saved.status === 'preparing'
    ? server === null ? 'Preparing…' : server >= 1 ? 'Finishing…' : `Preparing ${Math.round(server * 100)}%`
    : saved.status === 'queued' ? 'Waiting…' : `Saving ${Math.round(copyProgress(saved) * 100)}%`
}

export function SaveVideoButton({ video }: { video: VideoInfo }) {
  const saved = useSaved('video', video.id)
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const close = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [open])

  if (saved?.status === 'done') {
    return (
      <Link to={`/offline/video/${encodeURIComponent(video.id)}`} className="btn-secondary">
        <CircleArrowDown size={14} className="inline mr-1 text-green-500" />
        On this device
      </Link>
    )
  }
  if (saved && isActive(saved.status)) {
    const label = activeLabel(saved)
    return (
      <Link to="/offline" className="btn-secondary">
        <Loader size={14} className="inline mr-1 animate-spin" />
        {label}
      </Link>
    )
  }

  const choose = (quality: VideoQuality) => {
    setOpen(false)
    void saveVideo(video, quality)
  }
  return (
    <div ref={ref} className="relative inline-block">
      <button type="button" onClick={() => setOpen(o => !o)} className="btn-secondary" aria-haspopup="menu" aria-expanded={open}>
        <Smartphone size={14} className="inline mr-1" />
        {saved?.status === 'failed' ? 'Try saving again' : 'Save to device'}
      </button>
      {open && (
        <div role="menu" className="absolute left-0 top-full z-30 mt-1 w-56 overflow-hidden rounded-lg border border-neutral-700 bg-neutral-800 shadow-xl">
          <button type="button" role="menuitem" onClick={() => choose('720p')}
            className="block w-full px-3 py-2.5 text-left text-sm hover:bg-neutral-700">
            720p <span className="text-neutral-400">· about {sizeGuess(video.duration, '720p')}</span>
          </button>
          <button type="button" role="menuitem" onClick={() => choose('480p')}
            className="block w-full px-3 py-2.5 text-left text-sm hover:bg-neutral-700">
            480p, smaller <span className="text-neutral-400">· about {sizeGuess(video.duration, '480p')}</span>
          </button>
        </div>
      )}
    </div>
  )
}

/** Rough size of a saved video: about 15 MB a minute at 720p, 8 at 480p */
export function sizeGuess(seconds: number, quality: VideoQuality): string {
  const mbPerMinute = quality === '720p' ? 15 : 8
  const mb = Math.max(1, Math.round((seconds / 60) * mbPerMinute))
  return mb >= 1000 ? `${(mb / 1000).toFixed(1)} GB` : `${mb} MB`
}
