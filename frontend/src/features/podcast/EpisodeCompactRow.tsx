/**
 * A short episode row for Music Home: cover, title, show and time, then the
 * "…" menu. No description (the show page has the full card).
 */
import clsx from 'clsx'
import { thumbnailUrl } from '../../utils/playback'
import { EpisodeMenu } from './PodcastParts'
import { PublisherBadge } from '../../player/PlayerButtons'
import type { EpisodeState } from './podcast'
import { spotifyDuration, type EpisodeDownload } from './podcastEpisodes'
import type { PodcastEpisode } from './types'

export interface EpisodeCompactRowProps {
  episode: PodcastEpisode
  showTitle: string
  /** The show's cover, for an episode without its own picture */
  cover: string
  state: EpisodeState
  current: boolean
  playing: boolean
  isNew?: boolean
  dateText?: string
  download?: EpisodeDownload
  canDownload?: boolean
  onPlay: () => void
  onWatch?: () => void
  onDownload?: () => void
  onRemoveDownload?: () => void
  onMarkPlayed?: () => void
  onMarkUnplayed?: () => void
  onGoToShow?: () => void
}

export function EpisodeCompactRow({
  episode, showTitle, cover, state, current, playing, isNew = false, dateText = '', download = { state: 'none' }, canDownload = true,
  onPlay, onWatch, onDownload, onRemoveDownload, onMarkPlayed, onMarkUnplayed, onGoToShow,
}: EpisodeCompactRowProps) {
  const picture = episode.thumbnailUrl || cover
  const length = episode.durationSeconds && episode.durationSeconds > 0 ? spotifyDuration(episode.durationSeconds) : ''
  const meta = state.state === 'progress' ? `${spotifyDuration(state.leftSeconds)} left`
    : [dateText, length].filter(Boolean).join(' · ')
  return (
    <div data-testid="compact-episode" className={clsx('flex items-center gap-1 rounded-lg', current ? 'bg-neutral-800' : 'hover:bg-neutral-800/70')}>
      <button type="button" onClick={onPlay} aria-label={current && playing ? `Pause ${episode.title}` : `Play ${episode.title}`}
        className="flex min-h-11 min-w-0 flex-1 items-center gap-3 p-1 text-left">
        {picture ? <img src={thumbnailUrl(picture)} alt="" loading="lazy" className="h-14 w-14 shrink-0 rounded-md bg-neutral-800 object-cover" />
          : <span className="h-14 w-14 shrink-0 rounded-md bg-neutral-800" />}
        <span className="min-w-0 flex-1">
          <span className={clsx('flex items-center gap-2 text-sm font-semibold', current ? 'text-red-400' : 'text-primary')}>
            {isNew && <span data-testid="new-dot" role="img" aria-label="New episode" className="h-2 w-2 shrink-0 rounded-full bg-blue-500" />}
            <span className="truncate">{episode.title}</span>
          </span>
          <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-neutral-400">
            <span className="flex min-w-0">
              <span className="truncate">{showTitle}</span>
              {meta && <span className="shrink-0 whitespace-pre"> · {meta}</span>}
            </span>
            {episode.audioSource === 'publisher' && <PublisherBadge />}
          </span>
          {state.state === 'progress' && (
            <span className="mt-1.5 block h-1 overflow-hidden rounded-full bg-neutral-600">
              <span className="block h-full bg-red-600" style={{ width: `${Math.round(state.fraction * 100)}%` }} />
            </span>
          )}
        </span>
      </button>
      <EpisodeMenu down title={episode.title} played={state.state === 'played'} download={download} canDownload={canDownload}
        onWatch={episode.audioSource === 'publisher' ? undefined : onWatch} onDownload={onDownload} onRemove={onRemoveDownload}
        onMarkPlayed={onMarkPlayed} onMarkUnplayed={onMarkUnplayed} onGoToShow={onGoToShow} />
    </div>
  )
}
