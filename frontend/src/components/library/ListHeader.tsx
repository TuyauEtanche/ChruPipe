/**
 * The top of an album, playlist, liked songs or artist page: cover, title,
 * a line under it, Play and Shuffle, room for more buttons, and Download to
 * this device.
 */
import { useLocation } from 'react-router-dom'
import { Play, Shuffle } from 'lucide-react'
import type { MusicTrack } from '../../types'
import { thumbnailUrl } from '../../utils/playback'
import { playTracks } from '../../player/player'
import type { PlayFrom } from '../../player/playingFrom'
import { shuffleUpcoming } from '../../player/queue'
import { useMusicStore } from '../../player/useMusicStore'
import { SaveAllButton } from '../../offline/SaveButtons'

/** Plays the whole list in a random order, without turning shuffle on for later */
export function playShuffled(tracks: MusicTrack[], from?: PlayFrom) {
  if (tracks.length === 0) return
  const start = Math.floor(Math.random() * tracks.length)
  const reordered = [tracks[start], ...tracks.filter((_, i) => i !== start)]
  const wasOn = useMusicStore.getState().shuffle
  playTracks(wasOn ? reordered : shuffleUpcoming(reordered, 0), 0, from)
}

/** Up to 4 covers in a square (a playlist made of several albums) */
export function CoverMosaic({ covers, className }: { covers: string[]; className: string }) {
  if (covers.length < 4) {
    return covers[0]
      ? <img src={thumbnailUrl(covers[0])} alt="" className={`${className} object-cover bg-neutral-800`} />
      : <div className={`${className} bg-gradient-to-br from-neutral-700 to-neutral-900`} />
  }
  return (
    <div className={`${className} grid grid-cols-2 grid-rows-2 overflow-hidden bg-neutral-800`}>
      {covers.slice(0, 4).map((c, i) => <img key={i} src={thumbnailUrl(c)} alt="" className="h-full w-full object-cover" />)}
    </div>
  )
}

interface Props {
  label: string
  title: string
  subtitle?: string
  cover: React.ReactNode
  tracks: MusicTrack[]
  /** What Play and Shuffle use, when that isn't all of `tracks` (a playlist that is filtered or sorted) */
  playList?: MusicTrack[]
  /** More buttons after Play and Shuffle */
  actions?: React.ReactNode
}

export default function ListHeader({ label, title, subtitle, cover, tracks, playList, actions }: Props) {
  const toPlay = playList ?? tracks
  // The page's address names the list, for saving it on the phone
  const location = useLocation()
  const listId = location.pathname + location.search
  return (
    <div className="flex flex-col items-center gap-4 text-center sm:flex-row sm:items-end sm:text-left">
      {cover}
      <div className="min-w-0 max-w-full">
        <p className="text-xs uppercase tracking-widest text-neutral-400">{label}</p>
        <h1 className="mt-1 break-words text-2xl font-bold md:text-3xl">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-neutral-400">{subtitle}</p>}
        <div className="mt-4 flex flex-wrap items-center justify-center gap-3 sm:justify-start">
          <button type="button" onClick={() => playTracks(toPlay, 0, { title, to: listId })} disabled={toPlay.length === 0}
            className="flex items-center gap-2 rounded-full bg-red-600 px-6 py-2.5 text-sm font-semibold text-white hover:bg-red-500 disabled:opacity-50">
            <Play size={18} fill="currentColor" /> Play
          </button>
          <button type="button" onClick={() => playShuffled(toPlay, { title, to: listId })} disabled={toPlay.length === 0}
            className="flex items-center gap-2 rounded-full bg-neutral-800 px-6 py-2.5 text-sm font-semibold hover:bg-neutral-700 disabled:opacity-50">
            <Shuffle size={18} /> Shuffle
          </button>
          {actions}
          <SaveAllButton tracks={tracks} list={{ id: listId, label, title }} />
        </div>
      </div>
    </div>
  )
}

/** A round icon button for the header (Like, Save, Add to playlist…) */
export function HeaderButton({ label, onClick, pressed, children, disabled }: {
  label: string; onClick: () => void; pressed?: boolean; children: React.ReactNode; disabled?: boolean
}) {
  return (
    <button type="button" onClick={onClick} aria-label={label} title={label} aria-pressed={pressed} disabled={disabled}
      className="rounded-full bg-neutral-800 p-2.5 text-neutral-200 hover:bg-neutral-700 disabled:opacity-50">
      {children}
    </button>
  )
}
