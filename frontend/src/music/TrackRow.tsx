/**
 * One song in a list: tap to play, ⋮ for Play next / Add to queue / Start radio.
 */
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ListEnd, ListStart, MoreVertical, Radio, User } from 'lucide-react'
import clsx from 'clsx'
import type { MusicTrack } from '../types'
import { thumbnailUrl } from '../utils/playback'
import { addToQueue, playNext, startRadio } from './player'
import { formatTrackTime } from './queue'
import { selectCurrentTrack, useMusicStore } from './useMusicStore'

export function artistPath(artist: string): string {
  return `/music?type=songs&q=${encodeURIComponent(artist)}`
}

interface Props {
  track: MusicTrack
  onPlay: () => void
  /** Shows the position instead of the cover (album pages) */
  number?: number
  /** Extra button on the right, e.g. remove from the queue */
  trailing?: React.ReactNode
}

export default function TrackRow({ track, onPlay, number, trailing }: Props) {
  const isCurrent = useMusicStore(s => selectCurrentTrack(s)?.id === track.id)
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const navigate = useNavigate()

  useEffect(() => {
    if (!menuOpen) return
    const close = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false)
    }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [menuOpen])

  const menuItem = (label: string, Icon: typeof Radio, action: () => void) => (
    <button
      type="button"
      role="menuitem"
      onClick={() => { setMenuOpen(false); action() }}
      className="flex w-full items-center gap-3 px-3 py-2.5 text-left text-sm hover:bg-neutral-700"
    >
      <Icon size={16} className="text-neutral-400" /> {label}
    </button>
  )

  return (
    <div className="group relative flex items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-neutral-800/70" data-testid="track-row">
      <button type="button" onClick={onPlay} className="flex min-w-0 flex-1 items-center gap-3 text-left">
        {number != null ? (
          <span className={clsx('w-8 shrink-0 text-center text-sm tabular-nums', isCurrent ? 'text-red-400' : 'text-neutral-500')}>
            {number}
          </span>
        ) : (
          <img
            src={thumbnailUrl(track.thumbnailUrl)}
            alt=""
            loading="lazy"
            className="h-12 w-12 shrink-0 rounded object-cover bg-neutral-800"
          />
        )}
        <span className="min-w-0 flex-1">
          <span className={clsx('block truncate text-sm', isCurrent ? 'text-red-400' : 'text-primary')}>{track.title}</span>
          <span className="block truncate text-xs text-neutral-400">
            {track.artist}{track.duration > 0 ? ` · ${formatTrackTime(track.duration)}` : ''}
          </span>
        </span>
      </button>
      {trailing}
      <div ref={menuRef} className="relative shrink-0">
        <button
          type="button"
          aria-label={`More for ${track.title}`}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen(o => !o)}
          className="rounded-full p-2 text-neutral-400 hover:bg-neutral-700 hover:text-primary"
        >
          <MoreVertical size={18} />
        </button>
        {menuOpen && (
          <div role="menu" className="absolute right-0 top-full z-30 mt-1 w-48 overflow-hidden rounded-lg border border-neutral-700 bg-neutral-800 shadow-xl">
            {menuItem('Play next', ListStart, () => playNext(track))}
            {menuItem('Add to queue', ListEnd, () => addToQueue(track))}
            {menuItem('Start radio', Radio, () => startRadio(track))}
            {track.artist && menuItem('Go to artist', User, () => navigate(artistPath(track.artist)))}
          </div>
        )}
      </div>
    </div>
  )
}
