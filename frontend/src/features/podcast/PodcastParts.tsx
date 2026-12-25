/**
 * Podcasts in ChruPipe Music: the pieces the screens share. A show row
 * (search results, Your Library) and an episode row (show page). The buttons
 * the players share are in player/PlayerButtons.tsx.
 */
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { MoreHorizontal, Pause, Play } from 'lucide-react'
import clsx from 'clsx'
import type { PodcastEpisode } from './types'
import { thumbnailUrl } from '../../utils/playback'
import { DownloadButton, PublisherBadge } from '../../player/PlayerButtons'
import { episodeProgress } from './episodeProgress'
import { episodeState, formatMinutes, podcastShowPath, type EpisodeState } from './podcast'
import { episodeMetaLine, episodeSummary, type EpisodeDownload } from './podcastEpisodes'

/** A show in a list: cover, title, publisher. No id: a listed show nobody here follows yet, so there is no page to open */
export function ShowRow({ id, title, publisher, thumbnail, trailing }: {
  id: number | null; title: string; publisher: string; thumbnail: string; trailing?: React.ReactNode
}) {
  const body = <>
    {thumbnail ? <img src={thumbnailUrl(thumbnail)} alt="" loading="lazy" className="h-14 w-14 shrink-0 rounded-md object-cover bg-neutral-800" />
      : <span className="h-14 w-14 shrink-0 rounded-md bg-neutral-800" />}
    <span className="min-w-0">
      <span className="block truncate text-sm text-primary">{title}</span>
      <span className="block truncate text-xs text-neutral-400">Podcast{publisher ? ` · ${publisher}` : ''}</span>
    </span>
  </>
  return (
    <div className="flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-neutral-800/70">
      {id != null ? <Link to={podcastShowPath(id)} className="flex min-w-0 flex-1 items-center gap-3">{body}</Link>
        : <div className="flex min-w-0 flex-1 items-center gap-3">{body}</div>}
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
  showTitle: string
  state: EpisodeState
  /** This episode is the one in the player */
  current: boolean
  playing: boolean
  /** Blue dot: a new episode of a show you follow */
  isNew?: boolean
  /** "Sunday", "Dec 13"... (empty when unknown) */
  dateText?: string
  download?: EpisodeDownload
  /** Hides the download button (no profile signed in on this device) */
  canDownload?: boolean
  onPlay: () => void
  onWatch: () => void
  onDownload?: () => void
  onRemoveDownload?: () => void
  onMarkPlayed?: () => void
  onMarkUnplayed?: () => void
}

/**
 * An episode card like Spotify's: big picture, title (blue dot when new), show, a description, "Sunday • 1 hr 31 min"
 * (or the time left, with a thin bar), then the download button, "…" menu and Play. The description is plain text.
 */
export function EpisodeRow({
  episode, showTitle, state, current, playing, isNew = false, dateText = '', download = { state: 'none' }, canDownload = true,
  onPlay, onWatch, onDownload, onRemoveDownload, onMarkPlayed, onMarkUnplayed,
}: EpisodeRowProps) {
  const meta = episodeMetaLine(dateText, state, episode.durationSeconds)
  const { summary, full } = episodeSummary(episode.description, episode.feedDescription)
  const [expanded, setExpanded] = useState(false)
  const canExpand = full.length > summary.length
  return (
    <div data-testid="episode-row" className={clsx('rounded-xl p-3', current ? 'bg-neutral-800' : 'bg-neutral-900/60 hover:bg-neutral-800/70')}>
      <div className="flex gap-3">
        <button type="button" onClick={onPlay} aria-label={current && playing ? `Pause ${episode.title}` : `Play ${episode.title}`}
          className="relative aspect-video w-28 shrink-0 self-start overflow-hidden rounded-lg bg-neutral-800 md:w-56">
          {episode.thumbnailUrl && <img src={thumbnailUrl(episode.thumbnailUrl)} alt="" loading="lazy" className="h-full w-full object-cover" />}
        </button>
        <div className="min-w-0 flex-1">
          <p className={clsx('flex items-start gap-2 text-sm font-semibold', current ? 'text-red-400' : state.state === 'played' ? 'text-neutral-400' : 'text-primary')}>
            {isNew && <span data-testid="new-dot" role="img" aria-label="New episode" className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-blue-500" />}
            <span className="line-clamp-2">{episode.title}</span>
          </p>
          <p className="mt-0.5 flex items-center gap-2 text-xs text-neutral-400">
            <span className="truncate">{showTitle}</span>
            {episode.audioSource === 'publisher' && <PublisherBadge />}
          </p>
          {summary && (
            <p data-testid="episode-description" onClick={canExpand ? () => setExpanded(v => !v) : undefined}
              role={canExpand ? 'button' : undefined} tabIndex={canExpand ? 0 : undefined} aria-expanded={canExpand ? expanded : undefined}
              onKeyDown={canExpand ? e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setExpanded(v => !v) } } : undefined}
              className={clsx('mt-1 whitespace-pre-line text-xs text-neutral-300', !expanded && 'line-clamp-3 md:line-clamp-2', canExpand && 'cursor-pointer')}>
              {expanded ? full : summary}
            </p>
          )}
        </div>
      </div>
      <div className="mt-2 flex items-center gap-1">
        {state.state === 'played' && <span className="text-xs text-neutral-400">Played{meta ? ' • ' : ''}</span>}
        <span className="min-w-0 truncate text-xs text-neutral-300">{meta}</span>
        <span className="flex-1" />
        {canDownload && <DownloadButton title={episode.title} download={download} onDownload={onDownload} onRemove={onRemoveDownload} />}
        <EpisodeMenu title={episode.title} played={state.state === 'played'} download={download} canDownload={canDownload}
          onWatch={episode.audioSource === 'publisher' ? undefined : onWatch} onDownload={onDownload} onRemove={onRemoveDownload} onMarkPlayed={onMarkPlayed} onMarkUnplayed={onMarkUnplayed} />
        <button type="button" onClick={onPlay} aria-hidden tabIndex={-1}
          className="shrink-0 rounded-full bg-white p-2.5 text-black hover:scale-105">
          {current && playing ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}
        </button>
      </div>
      {state.state === 'progress' && (
        <div className="mt-2 h-1 overflow-hidden rounded-full bg-neutral-600">
          <div className="h-full bg-red-600" style={{ width: `${Math.round(state.fraction * 100)}%` }} />
        </div>
      )}
    </div>
  )
}

interface EpisodeMenuProps {
  title: string; played: boolean; download: EpisodeDownload; canDownload: boolean
  onWatch?: () => void; onDownload?: () => void; onRemove?: () => void; onMarkPlayed?: () => void; onMarkUnplayed?: () => void
  onGoToShow?: () => void
  /** Open below the button (rows near the top of a page would open under the top bar) */
  down?: boolean
}

/** "…": played or not, download or remove, watch the video, go to the show */
export function EpisodeMenu({ down = false, ...props }: EpisodeMenuProps) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [open])
  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => setOpen(o => !o)} aria-haspopup="menu" aria-expanded={open}
        aria-label={`More options for ${props.title}`} title="More"
        className="shrink-0 rounded-full p-2 text-neutral-300 hover:bg-neutral-700">
        <MoreHorizontal size={20} />
      </button>
      {open && (
        <div role="menu" className={clsx('absolute right-0 z-20 w-52 overflow-hidden rounded-lg bg-neutral-800 py-1 shadow-xl', down ? 'top-full mt-1' : 'bottom-full mb-1')}>
          <EpisodeMenuItems {...props} onPick={() => setOpen(false)} />
        </div>
      )}
    </div>
  )
}

/** The menu's entries (render-tested) */
export function EpisodeMenuItems({
  played, download, canDownload, onWatch, onDownload, onRemove, onMarkPlayed, onMarkUnplayed, onGoToShow, onPick,
}: Omit<EpisodeMenuProps, 'down' | 'title'> & { title?: string; onPick: () => void }) {
  const item = (label: string, fn: (() => void) | undefined) => fn && (
    <button type="button" role="menuitem" onClick={() => { onPick(); fn() }} className="block w-full px-4 py-2.5 text-left text-sm hover:bg-neutral-700">{label}</button>
  )
  return (
    <>
      {played ? item('Mark as unplayed', onMarkUnplayed) : item('Mark as played', onMarkPlayed)}
      {canDownload && (download.state === 'none' || download.state === 'failed') && item('Download', onDownload)}
      {canDownload && (download.state === 'saved' || download.state === 'working') && item('Remove download', onRemove)}
      {item('Watch video', onWatch)}
      {item('Go to show', onGoToShow)}
    </>
  )
}

/** Saved progress for an episode, as a row state */
export function savedEpisodeState(episode: PodcastEpisode): EpisodeState {
  return episodeState(episodeProgress.get(episode.videoId), episode.durationSeconds)
}
