/**
 * One song in a list: tap to play, ⋮ for Play next, Add to queue, Start radio,
 * Like, Add to playlist, Download to device and Go to artist.
 */
import { isPublisherAudio } from './playbackKind'
import { PublisherBadge } from '../features/podcast/PodcastParts'
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowDownToLine, CircleArrowDown, Heart, HeartOff, ListEnd, ListPlus, ListStart, Loader, MoreVertical, Radio, Trash2, User } from 'lucide-react'
import clsx from 'clsx'
import CoverImage from '../components/common/CoverImage'
import type { MusicTrack } from '../types'
import { thumbnailUrl } from '../utils/playback'
import { addToQueue, playNext, setNowPlayingOpen, startRadio } from './player'
import { addToMusicPlaylist, useIsLiked, useToggleLike } from './library'
import { ownerPath } from '../features/podcast/podcast'
import { trackMenuRules } from './trackMenuRules'
import { formatTrackTime } from './queue'
import { menuOpensUp, visibleBox } from './menuDirection'
import { selectCurrentTrack, useMusicStore } from './useMusicStore'
import { useSaved } from '../offline/useOfflineStore'
import { removeSaved, saveSongs } from '../offline/downloader'
import { isActive } from '../offline/types'

export interface TrackMenuItem {
  label: string
  icon: typeof Radio
  action: () => void
}

interface Props {
  track: MusicTrack
  onPlay: () => void
  /** Shows the position instead of the cover (album pages) */
  number?: number
  /** Extra button on the right, e.g. remove from the queue */
  trailing?: React.ReactNode
  /** Extra ⋮ menu entries, e.g. remove from a playlist */
  menuExtra?: TrackMenuItem[]
  /** Cover to show instead of the online one (saved on the phone) */
  coverUrl?: string
}

export default function TrackRow({ track, onPlay, number, trailing, menuExtra, coverUrl }: Props) {
  const isCurrent = useMusicStore(s => selectCurrentTrack(s)?.id === track.id)
  const [menuOpen, setMenuOpen] = useState(false)
  // Open the menu upwards when the song is near the bottom of the list
  const [menuUp, setMenuUp] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const navigate = useNavigate()
  const liked = useIsLiked(track.id)
  const toggleLike = useToggleLike()
  const saved = useSaved('song', track.id)
  const savedDone = saved?.status === 'done'
  const rules = trackMenuRules(track, liked)
  const saving = saved != null && isActive(saved.status)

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
          <CoverImage
            src={coverUrl ?? thumbnailUrl(track.thumbnailUrl)}
            loading="lazy"
            className="h-12 w-12 shrink-0 rounded object-cover bg-neutral-800"
          />
        )}
        <span className="min-w-0 flex-1">
          <span className={clsx('block truncate text-sm', isCurrent ? 'text-red-400' : 'text-primary')}>{track.title}</span>
          <span className="flex items-center gap-1 text-xs text-neutral-400">
            {savedDone && <CircleArrowDown size={13} className="shrink-0 text-green-500" aria-label="On this device" />}
            {saving && <Loader size={13} className="shrink-0 animate-spin text-neutral-400" aria-label="Downloading to this device" />}
            {isPublisherAudio(track) && <PublisherBadge />}
            <span className="truncate">{track.artist}{track.duration > 0 ? ` · ${formatTrackTime(track.duration)}` : ''}</span>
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
          onClick={e => {
            setMenuUp(menuOpensUp(e.currentTarget.getBoundingClientRect(), visibleBox(e.currentTarget)))
            setMenuOpen(o => !o)
          }}
          // The ::after makes the 34px button 44px to the touch
          className="relative rounded-full p-2 text-neutral-400 after:absolute after:-inset-[5px] hover:bg-neutral-700 hover:text-primary"
        >
          <MoreVertical size={18} />
        </button>
        {menuOpen && (
          <div role="menu" className={clsx('absolute right-0 z-30 w-56', menuUp ? 'bottom-full mb-1' : 'top-full mt-1', 'overflow-hidden rounded-lg border border-neutral-700 bg-neutral-800 shadow-xl')}>
            {menuItem('Play next', ListStart, () => playNext(track))}
            {menuItem('Add to queue', ListEnd, () => addToQueue(track))}
            {rules.radio && menuItem('Start radio', Radio, () => startRadio(track))}
            {rules.like === 'remove' && menuItem('Remove from liked songs', HeartOff, () => toggleLike.mutate({ track, liked: false }))}
            {rules.like === 'add' && menuItem('Like', Heart, () => toggleLike.mutate({ track, liked: true }))}
            {rules.playlist && menuItem('Add to playlist', ListPlus, () => addToMusicPlaylist([track]))}
            {saved && saved.status !== 'failed'
              ? menuItem(savedDone ? 'Remove from device' : 'Stop downloading', Trash2, () => { void removeSaved(saved.key) })
              : menuItem('Download to device', ArrowDownToLine, () => { void saveSongs([track]) })}
            {rules.goTo && menuItem(rules.goTo, User, () => { setNowPlayingOpen(false); navigate(ownerPath(track)) })}
            {menuExtra?.map(m => <div key={m.label}>{menuItem(m.label, m.icon, m.action)}</div>)}
          </div>
        )}
      </div>
    </div>
  )
}
