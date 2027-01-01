/**
 * The player above the bottom of the app while music is loaded: cover, song,
 * devices, like (back 15 s for a podcast episode) and play/pause (and next on
 * computers). Tap it for the full Now Playing screen. On phones in ChruPipe Music it floats as a rounded card
 * just above the tab bar, with a thin progress line along its bottom edge.
 */
import { useRef, type PointerEvent } from 'react'
import { flushSync } from 'react-dom'
import { Heart, Loader2, Pause, Play, SkipForward } from 'lucide-react'
import clsx from 'clsx'
import { thumbnailUrl } from '../utils/playback'
import { next, setNowPlayingOpen, toggle } from './player'
import { musicLog } from './diagnostics'
import { DevicesButton } from './DevicesButton'
import { useConnectStore } from '../connect/useConnectStore'
import { devicesPlaying } from '../connect/twoDevices'
import { PublisherBadge, SkipButton } from './PlayerButtons'
import { isPublisherAudio } from './playbackKind'
import { selectCurrentTrack, useMusicStore } from './useMusicStore'
import { useIsLiked, useToggleLike } from '../features/music/library'
import { useModeStore } from '../mode/appMode'
import { hasTabs } from '../mode/sides'
import { useBottomBanner } from '../components/layout/bottomBanner'

/** How far through the song, 0–100 */
export function progressPercent(position: number, duration: number): number {
  if (!(duration > 0) || !(position > 0)) return 0
  return Math.min(100, (position / duration) * 100)
}

export default function MiniPlayer() {
  const track = useMusicStore(selectCurrentTrack)
  const playing = useMusicStore(s => s.playing)
  const loading = useMusicStore(s => s.loading)
  const position = useMusicStore(s => s.position)
  const duration = useMusicStore(s => s.duration)
  const error = useMusicStore(s => s.error)
  const needsTap = useMusicStore(s => s.needsTap)
  const open = useMusicStore(s => s.nowPlayingOpen)
  const mode = useModeStore(s => s.mode)
  // Phones with a tab bar: a card floating above it. Computers in Music use the full player bar instead.
  const floating = hasTabs(mode)
  const liked = useIsLiked(track?.id)
  const toggleLike = useToggleLike()
  const banner = useBottomBanner()
  const playingCount = useConnectStore(devicesPlaying)
  const several = playingCount > 1 && !error && !needsTap
  const touch = useRef({ at: 0, noticed: 0 })

  // An iPhone took seconds to show the player while a song loaded (#282). The log splits that time: drawn by React,
  // the browser's next frame, painted. `longestGap` is how long no other work could run meanwhile.
  const onTouch = (e: PointerEvent) => { touch.current = { at: e.timeStamp, noticed: performance.now() } }
  const openPlayer = () => {
    const { at, noticed } = touch.current
    const tapped = performance.now()
    const since = () => performance.now() - tapped
    let last = tapped
    let longestGap = 0
    const beat = () => { const now = performance.now(); longestGap = Math.max(longestGap, now - last); last = now }
    const beats = setInterval(beat, 20)
    flushSync(() => setNowPlayingOpen(true))
    const drawn = since()
    requestAnimationFrame(() => {
      const frame = since()
      setTimeout(() => {
        beat()
        clearInterval(beats)
        musicLog('player opened', {
          touchToPage: noticed - at, pageToTap: tapped - noticed, drawn, frame, tapToScreen: since(), longestGap, loading,
        })
      })
    })
  }

  if (!track || open || banner !== 'music') return null
  const progress = progressPercent(position, duration)
  // An episode is not a song: it can't be liked
  const episode = track.kind === 'podcast'

  return (
    <div
      data-testid="mini-player"
      className={clsx('shrink-0 md:p-0', floating ? 'px-2 pb-1' : 'pb-[env(safe-area-inset-bottom)] md:pb-0', mode === 'music' && 'md:hidden')}
    >
      <div className={clsx(
        'relative overflow-hidden md:rounded-none md:border-t md:border-neutral-800 md:bg-neutral-900 md:shadow-none',
        floating ? 'rounded-lg bg-neutral-800 shadow-lg' : 'border-t border-neutral-800 bg-neutral-900',
      )}>
        <div className={clsx(
          'absolute h-0.5 bg-neutral-700/60 md:inset-x-0 md:top-0 md:bottom-auto',
          floating ? 'inset-x-2 bottom-0' : 'inset-x-0 top-0',
        )}>
          <div className="h-full rounded-full bg-red-500 md:rounded-none" style={{ width: `${progress}%` }} />
        </div>
        <div className="flex items-center gap-1 py-1.5 pl-1.5 pr-1 md:gap-3 md:px-3 md:py-2">
          <button
            type="button"
            onPointerDown={onTouch}
            onClick={openPlayer}
            aria-label={`Now playing: ${track.title} by ${track.artist}. Open the player`}
            className="flex min-w-0 flex-1 items-center gap-3 text-left"
          >
            <img src={thumbnailUrl(track.thumbnailUrl)} alt="" className="h-10 w-10 shrink-0 rounded object-cover bg-neutral-700" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium text-primary">{track.title}</span>
              <span className="flex items-center gap-1.5">
                {isPublisherAudio(track) && <PublisherBadge />}
                <span className={`truncate text-xs ${error ? 'text-amber-400' : 'text-neutral-400'}`}>
                  {error ?? (needsTap ? 'Tap play to start' : several ? <span className="text-red-400">{playingCount} devices playing</span> : track.artist)}
                </span>
              </span>
            </span>
          </button>
          <DevicesButton className="rounded-full p-2 hover:bg-neutral-700/60" size={20} />
          {episode ? <SkipButton direction="back" size={20} /> : (
            <button
              type="button"
              onClick={() => toggleLike.mutate({ track, liked: !liked })}
              aria-label={liked ? 'Remove from liked songs' : 'Like'}
              aria-pressed={liked}
              className={clsx('rounded-full p-2 hover:bg-neutral-700/60', liked ? 'text-red-500' : 'text-neutral-300')}
            >
              <Heart size={20} fill={liked ? 'currentColor' : 'none'} />
            </button>
          )}
          <button
            type="button"
            onClick={() => { void toggle() }}
            aria-label={playing ? 'Pause' : 'Play'}
            className="rounded-full p-2 text-primary hover:bg-neutral-700/60"
          >
            {loading ? <Loader2 size={22} className="animate-spin" />
              : playing ? <Pause size={22} fill="currentColor" /> : <Play size={22} fill="currentColor" />}
          </button>
          <button
            type="button"
            onClick={() => { void next(false) }}
            aria-label={episode ? 'Next episode' : 'Next song'}
            className={clsx('rounded-full p-2 text-primary hover:bg-neutral-700/60', floating && 'hidden md:block')}
          >
            <SkipForward size={20} fill="currentColor" />
          </button>
        </div>
      </div>
    </div>
  )
}
