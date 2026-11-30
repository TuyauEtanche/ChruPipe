/**
 * The bar above the bottom of the app while music is loaded: cover, song,
 * play/pause and next. Tap it for the full Now Playing screen.
 */
import { Loader2, Pause, Play, SkipForward } from 'lucide-react'
import { thumbnailUrl } from '../utils/playback'
import { next, setNowPlayingOpen, toggle } from './player'
import { selectCurrentTrack, useMusicStore } from './useMusicStore'

export default function MiniPlayer() {
  const track = useMusicStore(selectCurrentTrack)
  const playing = useMusicStore(s => s.playing)
  const loading = useMusicStore(s => s.loading)
  const position = useMusicStore(s => s.position)
  const duration = useMusicStore(s => s.duration)
  const error = useMusicStore(s => s.error)
  const needsTap = useMusicStore(s => s.needsTap)
  const open = useMusicStore(s => s.nowPlayingOpen)

  if (!track || open) return null
  const progress = duration > 0 ? Math.min(100, (position / duration) * 100) : 0

  return (
    <div className="relative shrink-0 border-t border-neutral-800 bg-neutral-900" data-testid="mini-player">
      <div className="absolute inset-x-0 top-0 h-0.5 bg-neutral-800">
        <div className="h-full bg-red-500" style={{ width: `${progress}%` }} />
      </div>
      <div className="flex items-center gap-3 px-3 py-2">
        <button
          type="button"
          onClick={() => setNowPlayingOpen(true)}
          aria-label={`Now playing: ${track.title} by ${track.artist}. Open the player`}
          className="flex min-w-0 flex-1 items-center gap-3 text-left"
        >
          <img src={thumbnailUrl(track.thumbnailUrl)} alt="" className="h-10 w-10 shrink-0 rounded object-cover bg-neutral-800" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm text-primary">{track.title}</span>
            <span className={`block truncate text-xs ${error ? 'text-amber-400' : 'text-neutral-400'}`}>
              {error ?? (needsTap ? 'Tap play to start' : track.artist)}
            </span>
          </span>
        </button>
        <button
          type="button"
          onClick={() => { void toggle() }}
          aria-label={playing ? 'Pause' : 'Play'}
          className="rounded-full p-2 text-primary hover:bg-neutral-800"
        >
          {loading ? <Loader2 size={22} className="animate-spin" />
            : playing ? <Pause size={22} fill="currentColor" /> : <Play size={22} fill="currentColor" />}
        </button>
        <button
          type="button"
          onClick={() => { void next(false) }}
          aria-label="Next song"
          className="rounded-full p-2 text-primary hover:bg-neutral-800"
        >
          <SkipForward size={20} fill="currentColor" />
        </button>
      </div>
    </div>
  )
}
