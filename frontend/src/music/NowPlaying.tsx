/**
 * Full-screen Now Playing: big cover, seek bar, controls, and the queue.
 */
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ChevronDown, Heart, ListMusic, ListPlus, Loader2, Pause, Play, Radio, Repeat, Repeat1,
  Shuffle, SkipBack, SkipForward, X,
} from 'lucide-react'
import clsx from 'clsx'
import { thumbnailUrl } from '../utils/playback'
import {
  clearQueue, cycleRepeat, jumpTo, next, previous, removeFromQueue, seek,
  setNowPlayingOpen, startRadio, toggle, toggleShuffle,
} from './player'
import { formatTrackTime } from './queue'
import { selectCurrentTrack, useMusicStore } from './useMusicStore'
import TrackRow from './TrackRow'
import { useModeStore } from '../mode/appMode'
import { DevicesButton } from './DevicesButton'
import { addToMusicPlaylist, useIsLiked, useToggleLike } from './library'
import { ownerPath } from './podcast'
import { PodcastControls } from './PodcastParts'
import EpisodeVideo from './EpisodeVideo'

export default function NowPlaying() {
  const musicMode = useModeStore(s => s.mode) === 'music'
  const open = useMusicStore(s => s.nowPlayingOpen)
  const track = useMusicStore(selectCurrentTrack)
  const queue = useMusicStore(s => s.queue)
  const index = useMusicStore(s => s.index)
  const playing = useMusicStore(s => s.playing)
  const loading = useMusicStore(s => s.loading)
  const position = useMusicStore(s => s.position)
  const duration = useMusicStore(s => s.duration)
  const shuffle = useMusicStore(s => s.shuffle)
  const repeat = useMusicStore(s => s.repeat)
  const error = useMusicStore(s => s.error)
  const needsTap = useMusicStore(s => s.needsTap)
  const radioLoading = useMusicStore(s => s.radioLoading)
  const videoOn = useMusicStore(s => s.episodeVideo)
  const [showQueue, setShowQueue] = useState(false)
  // While dragging the seek bar, show where it will go
  const [scrub, setScrub] = useState<number | null>(null)
  const navigate = useNavigate()
  const liked = useIsLiked(track?.id)
  const toggleLike = useToggleLike()

  // Close with Escape; stop the page behind from scrolling
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setNowPlayingOpen(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  useEffect(() => {
    if (open && !track) setNowPlayingOpen(false)
  }, [open, track])

  if (!open || !track) return null

  const total = duration > 0 ? duration : track.duration
  const shownPosition = scrub ?? position
  const upcoming = queue.slice(index + 1)
  const RepeatIcon = repeat === 'one' ? Repeat1 : Repeat
  // Episodes: no like, playlist or radio (those are for songs); speed, skip and sleep instead
  const episode = track.kind === 'podcast'

  return (
    <div
      // Computers on the Music side use their own full-screen view (desktop/FullScreenPlayer)
      className={`player-dark fixed inset-0 z-50 flex flex-col bg-gradient-to-b from-neutral-800 to-neutral-950 text-primary ${musicMode ? 'md:hidden' : ''}
                 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]`}
      role="dialog"
      aria-label="Now playing"
      data-testid="now-playing"
    >
      <div className="flex items-center justify-between px-4 py-3">
        <button type="button" onClick={() => setNowPlayingOpen(false)} aria-label="Close the player"
          className="rounded-full p-2 hover:bg-white/10">
          <ChevronDown size={26} />
        </button>
        <span className="text-xs font-semibold uppercase tracking-widest text-neutral-400">
          {showQueue ? 'Queue' : 'Now playing'}
        </span>
        <button type="button" onClick={() => setShowQueue(q => !q)}
          aria-label={showQueue ? 'Show the song' : 'Show the queue'} aria-pressed={showQueue}
          className={clsx('rounded-full p-2 hover:bg-white/10', showQueue && 'text-red-400')}>
          <ListMusic size={22} />
        </button>
      </div>

      <div className="mx-auto flex w-full max-w-md flex-1 flex-col overflow-hidden px-6">
        {showQueue ? (
          <div className="flex-1 overflow-y-auto overscroll-y-contain -mx-2 pb-4">
            <p className="px-2 pb-1 text-xs uppercase tracking-wide text-neutral-500">Playing</p>
            <TrackRow track={track} onPlay={() => setShowQueue(false)} />
            <div className="flex items-center justify-between px-2 pb-1 pt-4">
              <p className="text-xs uppercase tracking-wide text-neutral-500">
                Up next{upcoming.length ? ` · ${upcoming.length}` : ''}
              </p>
              <div className="flex items-center gap-4">
                <button type="button" onClick={() => addToMusicPlaylist(queue.slice(index))}
                  className="text-xs text-neutral-400 hover:text-primary">Save as playlist</button>
                {upcoming.length > 0 && (
                  <button type="button" onClick={() => { clearQueue(); setNowPlayingOpen(false) }}
                    className="text-xs text-neutral-400 hover:text-primary">Clear all</button>
                )}
              </div>
            </div>
            {upcoming.length === 0 && (
              <p className="px-2 py-3 text-sm text-neutral-400">
                {radioLoading ? 'Finding similar songs…' : 'Nothing queued. Start a radio to keep the music going.'}
              </p>
            )}
            {upcoming.map((t, i) => (
              <TrackRow
                key={`${t.id}-${index + 1 + i}`}
                track={t}
                onPlay={() => jumpTo(index + 1 + i)}
                trailing={
                  <button type="button" onClick={() => removeFromQueue(index + 1 + i)}
                    aria-label={`Remove ${t.title} from the queue`}
                    className="rounded-full p-2 text-neutral-500 hover:bg-neutral-700 hover:text-primary">
                    <X size={16} />
                  </button>
                }
              />
            ))}
          </div>
        ) : (
          <div className="flex flex-1 items-center justify-center py-4 min-h-0">
            {episode && videoOn ? <EpisodeVideo key={track.id} videoId={track.id} className="max-h-full" /> : (
              <img
                src={thumbnailUrl(track.thumbnailUrl)}
                alt=""
                className="aspect-square w-full max-h-full max-w-[min(100%,24rem)] rounded-xl object-cover bg-neutral-800 shadow-2xl"
              />
            )}
          </div>
        )}

        <div className="shrink-0 pb-6">
          <div className="flex items-end justify-between gap-3">
            <div className="min-w-0">
              <h2 className="truncate text-xl font-bold">{track.title}</h2>
              <button type="button"
                onClick={() => { setNowPlayingOpen(false); navigate(ownerPath(track)) }}
                className="max-w-full truncate text-left text-sm text-neutral-400 hover:text-primary hover:underline">
                {track.artist}
              </button>
            </div>
            {!episode && <div className="flex shrink-0 items-center">
              <button type="button" onClick={() => toggleLike.mutate({ track, liked: !liked })}
                aria-label={liked ? 'Remove from liked songs' : 'Like'} aria-pressed={liked} title={liked ? 'Liked' : 'Like'}
                className="rounded-full p-2 text-neutral-300 hover:bg-white/10">
                <Heart size={20} className={clsx(liked && 'text-red-500')} fill={liked ? 'currentColor' : 'none'} />
              </button>
              <button type="button" onClick={() => addToMusicPlaylist([track])}
                aria-label="Add to playlist" title="Add to playlist"
                className="rounded-full p-2 text-neutral-300 hover:bg-white/10">
                <ListPlus size={20} />
              </button>
              <button type="button" onClick={() => startRadio(track)} disabled={radioLoading}
                aria-label="Start a radio from this song" title="Start radio"
                className="rounded-full p-2 text-neutral-300 hover:bg-white/10 disabled:opacity-50">
                {radioLoading ? <Loader2 size={20} className="animate-spin" /> : <Radio size={20} />}
              </button>
            </div>}
          </div>

          {(error || needsTap) && (
            <p className={clsx('mt-2 text-xs', error ? 'text-amber-400' : 'text-neutral-300')}>
              {error ?? 'Tap play to start the sound'}
            </p>
          )}

          <div className="mt-4">
            <input
              type="range"
              min={0}
              max={Math.max(total, 1)}
              step={1}
              value={Math.min(shownPosition, Math.max(total, 1))}
              onChange={e => setScrub(Number(e.target.value))}
              onPointerUp={() => { if (scrub != null) { seek(scrub); setScrub(null) } }}
              onKeyUp={() => { if (scrub != null) { seek(scrub); setScrub(null) } }}
              onBlur={() => { if (scrub != null) { seek(scrub); setScrub(null) } }}
              aria-label="Seek"
              className="music-seek w-full"
              style={{ ['--progress' as string]: `${total > 0 ? (shownPosition / total) * 100 : 0}%` }}
            />
            <div className="mt-1 flex justify-between text-xs tabular-nums text-neutral-400">
              <span>{formatTrackTime(shownPosition)}</span>
              <span>{formatTrackTime(total)}</span>
            </div>
          </div>

          <div className="mt-3 flex items-center justify-between">
            <button type="button" onClick={toggleShuffle} aria-label="Shuffle" aria-pressed={shuffle}
              className={clsx('rounded-full p-2', shuffle ? 'text-red-400' : 'text-neutral-400 hover:text-primary')}>
              <Shuffle size={20} />
            </button>
            <button type="button" onClick={() => { void previous() }} aria-label="Previous song"
              className="rounded-full p-2 hover:bg-white/10">
              <SkipBack size={28} fill="currentColor" />
            </button>
            <button type="button" onClick={() => { void toggle() }} aria-label={playing ? 'Pause' : 'Play'}
              className="flex h-16 w-16 items-center justify-center rounded-full bg-white text-black hover:scale-105 transition-transform">
              {loading ? <Loader2 size={28} className="animate-spin" />
                : playing ? <Pause size={28} fill="currentColor" /> : <Play size={28} fill="currentColor" className="ml-1" />}
            </button>
            <button type="button" onClick={() => { void next(false) }} aria-label="Next song"
              className="rounded-full p-2 hover:bg-white/10">
              <SkipForward size={28} fill="currentColor" />
            </button>
            <button type="button" onClick={cycleRepeat}
              aria-label={repeat === 'off' ? 'Repeat: off' : repeat === 'all' ? 'Repeat: all' : 'Repeat: this song'}
              className={clsx('rounded-full p-2', repeat !== 'off' ? 'text-red-400' : 'text-neutral-400 hover:text-primary')}>
              <RepeatIcon size={20} />
            </button>
          </div>
          <PodcastControls track={track} className="mt-3" />
          <div className="mt-2 flex items-center justify-between">
            <DevicesButton className="rounded-full p-2 hover:bg-white/10" size={20} />
          </div>
        </div>
      </div>
    </div>
  )
}
