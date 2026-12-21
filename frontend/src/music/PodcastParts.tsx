/**
 * Podcasts in ChruPipe Music: the pieces the screens share. A show row
 * (search results, Your Library), an episode row (show page), the "Watch
 * video" action and the podcast controls under the player (speed, 15 s back,
 * 30 s forward, sleep timer).
 */
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Check, Gauge, Moon, Pause, Play, RotateCcw, RotateCw, Tv } from 'lucide-react'
import clsx from 'clsx'
import type { MusicTrack, PodcastEpisode } from '../types'
import { thumbnailUrl } from '../utils/playback'
import { cancelSleepTimer, cycleRate, forward, rewind, sleepAtEndOfTrack, startSleepTimer, toggle } from './player'
import { FORWARD_S, REWIND_S, formatRate } from './playbackKind'
import { SLEEP_MINUTES, formatRemaining, remainingMs } from './sleepTimer'
import { selectCurrentTrack, useMusicStore } from './useMusicStore'
import { episodeProgress } from './episodeProgress'
import { episodeState, formatMinutes, podcastShowPath, watchEpisodePath, type EpisodeState } from './podcast'

/** A show in a list: cover, title, publisher */
export function ShowRow({ id, title, publisher, thumbnail, trailing }: {
  id: number; title: string; publisher: string; thumbnail: string; trailing?: React.ReactNode
}) {
  return (
    <div className="flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-neutral-800/70">
      <Link to={podcastShowPath(id)} className="flex min-w-0 flex-1 items-center gap-3">
        <img src={thumbnailUrl(thumbnail)} alt="" loading="lazy" className="h-14 w-14 shrink-0 rounded-md object-cover bg-neutral-800" />
        <span className="min-w-0">
          <span className="block truncate text-sm text-primary">{title}</span>
          <span className="block truncate text-xs text-neutral-400">Podcast{publisher ? ` · ${publisher}` : ''}</span>
        </span>
      </Link>
      {trailing}
    </div>
  )
}

/** "45 min", "12 min left" or "Played", for an episode row */
export function episodeLine(state: EpisodeState, durationSeconds?: number | null): string {
  switch (state.state) {
    case 'played': return 'Played'
    case 'progress': return `${formatMinutes(state.leftSeconds)} left`
    case 'new': return durationSeconds && durationSeconds > 0 ? formatMinutes(durationSeconds) : ''
  }
}

export interface EpisodeRowProps {
  episode: PodcastEpisode
  state: EpisodeState
  /** This episode is the one in the player */
  current: boolean
  playing: boolean
  onPlay: () => void
  onWatch: () => void
}

export function EpisodeRow({ episode, state, current, playing, onPlay, onWatch }: EpisodeRowProps) {
  const line = episodeLine(state, episode.durationSeconds)
  return (
    <div data-testid="episode-row" className={clsx('flex items-center gap-3 rounded-lg px-2 py-2.5', current ? 'bg-neutral-800' : 'hover:bg-neutral-800/70')}>
      <button type="button" onClick={onPlay} className="flex min-w-0 flex-1 items-center gap-3 text-left"
        aria-label={current && playing ? `Pause ${episode.title}` : `Play ${episode.title}`}>
        <span className="relative h-14 w-24 shrink-0 overflow-hidden rounded-md bg-neutral-800">
          {episode.thumbnailUrl && <img src={thumbnailUrl(episode.thumbnailUrl)} alt="" loading="lazy" className="h-full w-full object-cover" />}
          {state.state === 'progress' && (
            <span className="absolute inset-x-0 bottom-0 h-1 bg-neutral-600">
              <span className="block h-full bg-red-600" style={{ width: `${Math.round(state.fraction * 100)}%` }} />
            </span>
          )}
        </span>
        <span className="min-w-0">
          <span className={clsx('line-clamp-2 text-sm', current ? 'text-red-400' : state.state === 'played' ? 'text-neutral-400' : 'text-primary')}>
            {episode.title}
          </span>
          <span className="mt-0.5 flex items-center gap-1 text-xs text-neutral-400">
            {state.state === 'played' && <Check size={12} aria-hidden />}
            {line}
          </span>
        </span>
      </button>
      <button type="button" onClick={onWatch} aria-label={`Watch the video of ${episode.title}`} title="Watch video"
        className="shrink-0 rounded-full p-2 text-neutral-400 hover:bg-neutral-700 hover:text-primary">
        <Tv size={18} />
      </button>
      <button type="button" onClick={onPlay} aria-hidden tabIndex={-1}
        className="shrink-0 rounded-full bg-neutral-800 p-2 text-primary hover:bg-neutral-700">
        {current && playing ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}
      </button>
    </div>
  )
}

/** Saved progress for an episode, as a row state */
export function savedEpisodeState(episode: PodcastEpisode): EpisodeState {
  return episodeState(episodeProgress.get(episode.videoId), episode.durationSeconds)
}

/**
 * "Watch video": pauses the audio and opens the episode in the video player,
 * at the spot the audio reached (or the saved spot when it isn't playing).
 */
export function useWatchEpisode() {
  const navigate = useNavigate()
  return (videoId: string) => {
    const state = useMusicStore.getState()
    const current = selectCurrentTrack(state)
    let at = 0
    if (current?.id === videoId) {
      at = state.position
      if (state.playing) void toggle()
    } else {
      const saved = episodeProgress.get(videoId)
      if (saved && !saved.done) at = saved.position
    }
    navigate(watchEpisodePath(videoId, at))
  }
}

/** Podcast speed; each tap moves to the next speed */
export function RateButton({ compact = false }: { compact?: boolean }) {
  const rate = useMusicStore(s => s.rate)
  return (
    <button type="button" onClick={cycleRate} aria-label={`Speed ${formatRate(rate)}`} title="Speed"
      className="min-w-[3rem] rounded-full px-2 py-1.5 text-sm font-semibold tabular-nums text-neutral-200 hover:bg-white/10">
      {compact ? formatRate(rate) : <span className="flex items-center gap-1"><Gauge size={16} aria-hidden />{formatRate(rate)}</span>}
    </button>
  )
}

export function SkipButton({ direction, size }: { direction: 'back' | 'forward'; size: number }) {
  const back = direction === 'back'
  const s = back ? REWIND_S : FORWARD_S
  const Icon = back ? RotateCcw : RotateCw
  return (
    <button type="button" onClick={back ? rewind : forward} aria-label={`${back ? 'Back' : 'Forward'} ${s} seconds`}
      title={`${back ? 'Back' : 'Forward'} ${s} s`} className="relative rounded-full p-2 text-neutral-200 hover:bg-white/10">
      <Icon size={size} />
      <span className="absolute inset-0 flex items-center justify-center text-[9px] font-bold">{s}</span>
    </button>
  )
}

/** Watch video: shows or hides the picture inside the player where there is room for it (`inline`), else opens the video page */
export function WatchButton({ track, size, inline = false }: { track: MusicTrack; size: number; inline?: boolean }) {
  const watch = useWatchEpisode()
  const open = useMusicStore(s => s.episodeVideo)
  const shown = inline && open
  return (
    <button type="button" aria-pressed={inline ? shown : undefined}
      onClick={() => (inline ? useMusicStore.setState({ episodeVideo: !open }) : watch(track.id))}
      aria-label={shown ? 'Hide the video' : 'Watch the video'} title={shown ? 'Hide video' : 'Watch video'}
      className={clsx('rounded-full p-2 hover:bg-white/10', shown ? 'text-red-400' : 'text-neutral-200')}>
      <Tv size={size} />
    </button>
  )
}

/**
 * Phones (Now Playing): speed, 15 s back, 30 s forward, sleep timer and
 * Watch video for the episode in the player. Renders nothing for songs.
 */
export function PodcastControls({ track, className }: { track: MusicTrack | null; className?: string }) {
  if (!track || track.kind !== 'podcast') return null
  return (
    <div data-testid="podcast-controls" className={clsx('flex items-center justify-between', className)}>
      <RateButton />
      <SkipButton direction="back" size={22} />
      <SkipButton direction="forward" size={22} />
      <SleepButton size={20} />
      <WatchButton track={track} size={20} inline />
    </div>
  )
}

export function SleepButton({ size }: { size: number }) {
  const sleep = useMusicStore(s => s.sleep)
  const [open, setOpen] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const ref = useRef<HTMLDivElement>(null)

  // The minutes left tick down while a timed sleep runs
  useEffect(() => {
    if (sleep?.mode !== 'time') return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [sleep])

  useEffect(() => {
    if (!open) return
    const close = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [open])

  const label = sleep?.mode === 'time' ? formatRemaining(remainingMs(sleep, now))
    : sleep?.mode === 'track' ? 'End' : null
  const pick = (fn: () => void) => { fn(); setOpen(false) }
  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => setOpen(o => !o)} aria-label={label ? `Sleep timer: ${label}` : 'Sleep timer'}
        aria-expanded={open} title="Sleep timer"
        className={clsx('flex items-center gap-1 rounded-full p-2 hover:bg-white/10', sleep ? 'text-red-400' : 'text-neutral-200')}>
        <Moon size={size} />
        {label && <span className="text-xs tabular-nums">{label}</span>}
      </button>
      {open && (
        <div role="menu" className="absolute bottom-full right-0 z-10 mb-2 w-48 overflow-hidden rounded-lg bg-neutral-800 py-1 text-sm shadow-xl">
          {SLEEP_MINUTES.map(m => (
            <button key={m} type="button" role="menuitem" onClick={() => pick(() => startSleepTimer(m))}
              className="block w-full px-4 py-2 text-left hover:bg-neutral-700">{m} minutes</button>
          ))}
          <button type="button" role="menuitem" onClick={() => pick(sleepAtEndOfTrack)}
            className="block w-full px-4 py-2 text-left hover:bg-neutral-700">End of episode</button>
          {sleep && (
            <button type="button" role="menuitem" onClick={() => pick(cancelSleepTimer)}
              className="block w-full px-4 py-2 text-left text-red-400 hover:bg-neutral-700">Turn off</button>
          )}
        </div>
      )}
    </div>
  )
}
