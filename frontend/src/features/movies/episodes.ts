/** A show's episodes in order, and which one its page opens on */
import type { HistoryModel } from '../../types'
import { resumePosition } from '../../hooks/useWatchProgress'
import type { MovieEpisode } from './api'
import { parseMoviesId } from './ids'

/** By season and episode; season 0 (specials) last */
export const inOrder = (episodes: MovieEpisode[]) => [...episodes].sort((a, b) =>
  (a.season || Infinity) - (b.season || Infinity) || a.episode - b.episode)

/** The one after this one; specials are never reached by playing on */
export function episodeAfter(ordered: MovieEpisode[], current: Pick<MovieEpisode, 'season' | 'episode'>) {
  const at = ordered.findIndex(e => e.season === current.season && e.episode === current.episode)
  const next = at < 0 ? undefined : ordered[at + 1]
  return next && next.season > 0 ? next : undefined
}

/** The asked one; else the one left partway, or after the last one finished; else the first */
export function openingEpisode(
  ordered: MovieEpisode[],
  showId: string,
  history: HistoryModel[] | undefined,
  asked?: { season: number; episode: number },
) {
  const find = (at: { season?: number; episode?: number }) => ordered.find(e => e.season === at.season && e.episode === at.episode)
  if (asked && find(asked)) return find(asked)
  for (const entry of history ?? []) {
    const ref = parseMoviesId(entry.videoId)
    if (ref?.type !== 'series' || ref.id !== showId) continue
    const watched = find(ref)
    if (!watched) continue
    return resumePosition(entry, entry.duration) !== null || entry.watchedSeconds <= 10 ? watched : episodeAfter(ordered, watched) ?? watched
  }
  return ordered[0]
}
