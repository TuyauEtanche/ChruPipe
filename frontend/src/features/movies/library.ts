/** What History and My list hold of this side */
import type { HistoryModel, WatchlistModel } from '../../types'
import { resumePosition } from '../../hooks/useWatchProgress'
import { isMoviesId, parseMoviesId, showKey, type MoviesRef } from './ids'

/** One entry for each film or show, the newest first (History comes that way) */
export function latestPerTitle<T extends { videoId: string }>(entries: T[] | undefined): T[] {
  const seen = new Set<string>()
  return (entries ?? []).filter(entry => {
    if (!isMoviesId(entry.videoId)) return false
    const ref = parseMoviesId(entry.videoId)
    if (!ref) return false
    const title = `${ref.type}:${ref.id}`
    if (seen.has(title)) return false
    seen.add(title)
    return true
  })
}

/** Films and shows left partway: the newest entry of each, when it isn't finished */
export const continueWatching = (history: HistoryModel[] | undefined) =>
  latestPerTitle(history).filter(entry => resumePosition(entry, entry.duration) !== null)

export const progressOf = (entry: Pick<HistoryModel, 'watchedSeconds' | 'duration'>) =>
  entry.duration > 0 ? Math.min(100, Math.round(100 * entry.watchedSeconds / entry.duration)) : 0

/** The My list entry of a film or a show */
export function listEntry(list: WatchlistModel[] | undefined, ref: Pick<MoviesRef, 'type' | 'id'>) {
  const key = ref.type === 'movie' ? `movies:movie:${ref.id}` : showKey(ref.id)
  return list?.find(entry => entry.videoId === key)
}
