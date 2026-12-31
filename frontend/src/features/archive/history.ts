/** The Archive's part of History: what to pick up again, and what was watched */
import { isWatched } from '../../utils/watched'
import type { HistoryModel, VideoModel } from '../../types'

/** Archive ids are "<source>:<key>"; most recent first */
function archiveEntries(history: HistoryModel[] | undefined, watched: boolean): HistoryModel[] {
  return (history ?? [])
    .filter(h => h.service === 'archive' && h.videoId.includes(':') && isWatched(h, h.duration) === watched)
    .sort((a, b) => b.watchedAt.localeCompare(a.watchedAt))
}

/** Unfinished archive VODs */
export const continueWatching = (history: HistoryModel[] | undefined) => archiveEntries(history, false)

/** Finished archive VODs */
export const watchedVods = (history: HistoryModel[] | undefined) => archiveEntries(history, true)

export function historyVideo(entry: HistoryModel): VideoModel {
  return {
    id: entry.videoId, title: entry.title, uploader: entry.uploader, uploaderUrl: '',
    duration: entry.duration, viewCount: 0, uploadDate: '', thumbnailUrl: entry.thumbnailUrl,
    isLive: false, url: '', service: 'archive',
  }
}
