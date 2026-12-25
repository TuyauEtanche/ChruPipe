/**
 * Computers, ChruPipe Music: the player bar along the bottom. Song and like
 * on the left; shuffle, back, play, next, repeat and the seek bar in the
 * middle; queue, devices, volume and full screen on the right.
 */
import { useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Heart, ListMusic, Loader2, Maximize2, Minimize2, Pause, Play, Repeat, Repeat1, Shuffle, SkipBack, SkipForward,
  Volume1, Volume2, VolumeX,
} from 'lucide-react'
import clsx from 'clsx'
import { thumbnailUrl } from '../../utils/playback'
import {
  cycleRepeat, next, previous, seek, setVolume, showPanel, toggle, toggleShuffle,
} from '../player'
import { formatTrackTime } from '../queue'
import { selectCurrentTrack, useMusicStore } from '../useMusicStore'
import { useIsLiked, useToggleLike } from '../library'
import { ownerPath } from '../../features/podcast/podcast'
import { PublisherBadge, RateButton, SkipButton, SleepButton, WatchButton } from '../../features/podcast/PodcastParts'
import { isPublisherAudio } from '../playbackKind'
import { DevicesButton } from '../DevicesButton'
import { coverClickOpens } from '../desktop'
import { enterFullScreen, leaveFullScreen } from './FullScreenPlayer'

export function SeekBar({ className }: { className?: string }) {
  const position = useMusicStore(s => s.position)
  const duration = useMusicStore(s => s.duration)
  const [scrub, setScrub] = useState<number | null>(null)
  const shown = scrub ?? position
  const total = Math.max(duration, 1)
  const done = () => { if (scrub != null) { seek(scrub); setScrub(null) } }
  return (
    <div className={clsx('flex items-center gap-2 text-xs tabular-nums text-neutral-400', className)}>
      <span className="w-10 text-right">{formatTrackTime(shown)}</span>
      <input type="range" min={0} max={total} step={1} value={Math.min(shown, total)}
        onChange={e => setScrub(Number(e.target.value))}
        onPointerUp={done} onKeyUp={done} onBlur={done}
        aria-label="Seek" className="music-seek flex-1"
        style={{ ['--progress' as string]: `${duration > 0 ? (shown / duration) * 100 : 0}%` }} />
      <span className="w-10">{formatTrackTime(duration)}</span>
    </div>
  )
}

function PlayButton({ playing, loading }: { playing: boolean; loading: boolean }) {
  return (
    <button type="button" onClick={() => { void toggle() }} aria-label={playing ? 'Pause' : 'Play'}
      className="flex h-9 w-9 items-center justify-center rounded-full bg-primary text-surface transition-transform hover:scale-105">
      {loading ? <Loader2 size={18} className="animate-spin" />
        : playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" className="ml-0.5" />}
    </button>
  )
}

export default function PlayerBar() {
  const track = useMusicStore(selectCurrentTrack)
  const playing = useMusicStore(s => s.playing)
  const loading = useMusicStore(s => s.loading)
  const shuffle = useMusicStore(s => s.shuffle)
  const repeat = useMusicStore(s => s.repeat)
  const volume = useMusicStore(s => s.volume)
  const panel = useMusicStore(s => s.panel)
  const error = useMusicStore(s => s.error)
  const liked = useIsLiked(track?.id)
  const toggleLike = useToggleLike()
  const [lastVolume, setLastVolume] = useState(1)
  const fullScreen = useMusicStore(s => s.nowPlayingOpen)

  if (!track) return null
  const RepeatIcon = repeat === 'one' ? Repeat1 : Repeat
  const episode = track.kind === 'podcast'
  const VolumeIcon = volume === 0 ? VolumeX : volume < 0.5 ? Volume1 : Volume2

  return (
    <div data-testid="player-bar" className="hidden shrink-0 grid-cols-[1fr_minmax(0,2fr)_1fr] items-center gap-4 px-3 py-2 md:grid">
      {/* The song */}
      <div className="flex min-w-0 items-center gap-3">
        <button type="button" aria-label="Show what's playing" className="shrink-0"
          onClick={() => {
            if (coverClickOpens(window.matchMedia('(min-width: 1024px)').matches) === 'panel') useMusicStore.setState({ panel: 'playing' })
            else enterFullScreen()
          }}>
          <img src={thumbnailUrl(track.thumbnailUrl)} alt="" className="h-14 w-14 rounded object-cover bg-neutral-800" />
        </button>
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{track.title}</p>
          {isPublisherAudio(track) && <PublisherBadge />}
          {error
            ? <p className="truncate text-xs text-amber-400">{error}</p>
            : <Link to={ownerPath(track)} className="block truncate text-xs text-neutral-400 hover:text-primary hover:underline">{track.artist}</Link>}
        </div>
        {track.kind !== 'podcast' && (
          <button type="button" onClick={() => toggleLike.mutate({ track, liked: !liked })}
            aria-label={liked ? 'Remove from liked songs' : 'Like'} aria-pressed={liked}
            className={clsx('shrink-0 rounded-full p-2 hover:bg-neutral-800', liked ? 'text-red-500' : 'text-neutral-400 hover:text-primary')}>
            <Heart size={18} fill={liked ? 'currentColor' : 'none'} />
          </button>
        )}
      </div>

      {/* Controls and seek bar */}
      <div className="flex flex-col items-center gap-1">
        <div className="flex items-center gap-4">
          {episode ? <>
            <SleepButton size={18} />
            <SkipButton direction="back" size={20} />
            <PlayButton playing={playing} loading={loading} />
            <SkipButton direction="forward" size={20} />
            <RateButton compact />
          </> : <>
          <button type="button" onClick={toggleShuffle} aria-label="Shuffle" aria-pressed={shuffle}
            className={clsx('rounded-full p-1.5', shuffle ? 'text-red-400' : 'text-neutral-400 hover:text-primary')}>
            <Shuffle size={18} />
          </button>
          <button type="button" onClick={() => { void previous() }} aria-label="Previous song" className="rounded-full p-1.5 text-neutral-300 hover:text-primary">
            <SkipBack size={20} fill="currentColor" />
          </button>
          <PlayButton playing={playing} loading={loading} />
          <button type="button" onClick={() => { void next(false) }} aria-label="Next song" className="rounded-full p-1.5 text-neutral-300 hover:text-primary">
            <SkipForward size={20} fill="currentColor" />
          </button>
          <button type="button" onClick={cycleRepeat}
            aria-label={repeat === 'off' ? 'Repeat: off' : repeat === 'all' ? 'Repeat: all' : 'Repeat: this song'}
            className={clsx('rounded-full p-1.5', repeat !== 'off' ? 'text-red-400' : 'text-neutral-400 hover:text-primary')}>
            <RepeatIcon size={18} />
          </button>
          </>}
        </div>
        <SeekBar className="w-full max-w-xl" />
      </div>

      {/* Podcast controls, queue, devices, volume, full screen */}
      <div className="flex items-center justify-end gap-1">
        {episode && <WatchButton track={track} size={18} />}
        <button type="button" onClick={() => showPanel('queue')} aria-label="Queue" aria-pressed={panel === 'queue'}
          className={clsx('hidden rounded-full p-2 lg:block', panel === 'queue' ? 'text-red-400' : 'text-neutral-400 hover:text-primary')}>
          <ListMusic size={18} />
        </button>
        <DevicesButton className="rounded-full p-2 hover:text-primary" size={18} />
        <button type="button" aria-label={volume === 0 ? 'Unmute' : 'Mute'}
          onClick={() => { if (volume > 0) { setLastVolume(volume); setVolume(0) } else setVolume(lastVolume || 1) }}
          className="rounded-full p-2 text-neutral-400 hover:text-primary">
          <VolumeIcon size={18} />
        </button>
        <input type="range" min={0} max={100} step={1} value={Math.round(volume * 100)}
          onChange={e => setVolume(Number(e.target.value) / 100)} aria-label="Volume"
          className="music-seek w-24" style={{ ['--progress' as string]: `${volume * 100}%` }} />
        <button type="button" onClick={() => (fullScreen ? leaveFullScreen() : enterFullScreen())}
          aria-label={fullScreen ? 'Exit full screen' : 'Full screen'} title={fullScreen ? 'Exit full screen' : 'Full screen'}
          className="rounded-full p-2 text-neutral-400 hover:text-primary">
          {fullScreen ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
        </button>
      </div>
    </div>
  )
}
