/**
 * The podcast buttons the players share (speed, 15 s back, 30 s forward, sleep
 * timer, download, "Watch video") and the "Publisher audio" badge.
 */
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowDownToLine, CircleCheck, Gauge, Moon, RotateCcw, RotateCw, Tv } from 'lucide-react'
import clsx from 'clsx'
import type { MusicTrack } from '../types'
import { cancelSleepTimer, cycleRate, forward, rewind, sleepAtEndOfTrack, startSleepTimer, toggle } from './player'
import { FORWARD_S, REWIND_S, formatRate, youtubeIdOf } from './playbackKind'
import { SLEEP_MINUTES } from './sleepTimer'
import { useSleepLabel } from './useSleepLabel'
import { selectCurrentTrack, useMusicStore } from './useMusicStore'
import { episodeProgress } from '../features/podcast/episodeProgress'
import { watchEpisodePath } from '../features/podcast/podcast'
import type { EpisodeDownload } from '../features/podcast/podcastEpisodes'

/** Marks an episode that isn't on YouTube: words, not only a colour */
export function PublisherBadge({ className }: { className?: string }) {
  return (
    <span data-testid="publisher-badge"
      className={clsx('inline-block shrink-0 whitespace-nowrap rounded border border-sky-400/60 px-1 text-[10px] font-semibold leading-4 text-sky-300', className)}>
      Publisher audio
    </span>
  )
}

/** Not saved (download icon) · downloading (ring) · saved (green check, tap to remove) · failed (retry) */
export function DownloadButton({ title, download, onDownload, onRemove, className }: {
  title: string; download: EpisodeDownload; onDownload?: () => void; onRemove?: () => void; className?: string
}) {
  const base = clsx('shrink-0 rounded-full hover:bg-neutral-700', className ?? 'p-2')
  switch (download.state) {
    case 'saved':
      return (
        <button type="button" onClick={onRemove} aria-label={`Downloaded. Remove ${title} from this device`} title="On this device. Tap to remove" className={base}>
          <CircleCheck size={22} className="text-green-500" fill="currentColor" stroke="black" />
        </button>
      )
    case 'working':
      return (
        <button type="button" onClick={onRemove} aria-label={`Downloading ${title}: ${Math.round(download.progress * 100)}%. Tap to cancel`} title="Downloading. Tap to cancel" className={base}>
          <MiniRing progress={download.progress} />
        </button>
      )
    case 'failed':
      return (
        <button type="button" onClick={onDownload} aria-label={`Couldn't download ${title}. Try again`} title="Couldn't download. Tap to try again" className={base}>
          <RotateCw size={20} className="text-amber-400" />
        </button>
      )
    default:
      return (
        <button type="button" onClick={onDownload} aria-label={`Download ${title} to this device`} title="Download to this device" className={clsx(base, 'text-neutral-300')}>
          <ArrowDownToLine size={20} />
        </button>
      )
  }
}

function MiniRing({ progress }: { progress: number }) {
  const r = 9
  const around = 2 * Math.PI * r
  const p = Math.min(1, Math.max(0, progress))
  return (
    <svg viewBox="0 0 24 24" width={22} height={22} className="-rotate-90" aria-hidden>
      <circle cx="12" cy="12" r={r} fill="none" strokeWidth="3" className="stroke-neutral-700" />
      <circle cx="12" cy="12" r={r} fill="none" strokeWidth="3" strokeLinecap="round" className="stroke-red-600"
        strokeDasharray={around} strokeDashoffset={around * (1 - Math.max(p, 0.05))} />
    </svg>
  )
}

/**
 * "Watch video": pauses the audio and opens the episode in the video player,
 * at the spot the audio reached (or the saved spot when it isn't playing).
 */
export function useWatchEpisode() {
  const navigate = useNavigate()
  /** `videoId` is the episode's identity; `youtubeId` the video to open (they differ for feed episodes) */
  return (videoId: string, youtubeId: string = videoId) => {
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
    navigate(watchEpisodePath(youtubeId, at))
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
      <span className={clsx('absolute inset-0 flex items-center justify-center font-bold', size >= 30 ? 'text-xs' : 'text-[9px]')}>{s}</span>
    </button>
  )
}

/** Watch video: shows or hides the picture inside the player where there is room for it (`inline`), else opens the video page */
export function WatchButton({ track, size, inline = false }: { track: MusicTrack; size: number; inline?: boolean }) {
  const watch = useWatchEpisode()
  const open = useMusicStore(s => s.episodeVideo)
  const shown = inline && open
  const youtubeId = youtubeIdOf(track)
  if (youtubeId === null) return null // publisher audio has no video
  return (
    <button type="button" aria-pressed={inline ? shown : undefined}
      onClick={() => (inline ? useMusicStore.setState({ episodeVideo: !open }) : watch(track.id, youtubeId))}
      aria-label={shown ? 'Hide the video' : 'Watch the video'} title={shown ? 'Hide video' : 'Watch video'}
      className={clsx('rounded-full p-2 hover:bg-white/10', shown ? 'text-red-400' : 'text-neutral-200')}>
      <Tv size={size} />
    </button>
  )
}

export function SleepButton({ size }: { size: number }) {
  const { sleep, short: label } = useSleepLabel()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const close = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [open])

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
