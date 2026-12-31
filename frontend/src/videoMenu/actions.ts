/**
 * What the ⋮ menu does. Each action says how it went in the message bar; a failed one changes nothing.
 * The server calls come in as arguments (the menu passes the app's own mutations), and nothing here depends on the
 * menu or the card still being on screen: Undo works after both are gone.
 */
import type { QueryClient } from '@tanstack/react-query'
import { apiErrorMessage, historyApi } from '../api/client'
import { showMessage } from '../components/ui/snackbarStore'
import { toConnectVideo } from '../features/video/queue/queue'
import type { ConnectVideo, QueueItem } from '../connect/types'
import type { HistoryModel, VideoModel, WatchlistModel } from '../types'
import { historyPayload, type HistoryPayload } from '../utils/watched'

async function attempt(work: () => Promise<unknown>, done: string, failed: string) {
  try {
    await work()
    showMessage(done)
  } catch (error) {
    showMessage(apiErrorMessage(error, failed))
  }
}

export function playNext(add: (v: { video: ConnectVideo; next?: boolean }) => Promise<unknown>, video: VideoModel) {
  return attempt(() => add({ video: toConnectVideo(video), next: true }), 'Will play next', "Couldn't add to the queue")
}

export function toggleQueue(
  deps: { add: (v: { video: ConnectVideo; next?: boolean }) => Promise<unknown>; remove: (id: number) => Promise<unknown> },
  video: VideoModel, queued: QueueItem | undefined,
) {
  return queued
    ? attempt(() => deps.remove(queued.id), 'Removed from queue', "Couldn't remove from the queue")
    : attempt(() => deps.add({ video: toConnectVideo(video) }), 'Added to queue', "Couldn't add to the queue")
}

export function toggleWatchLater(
  deps: { add: (v: Omit<WatchlistModel, 'id' | 'addedAt'>) => Promise<unknown>; remove: (id: number) => Promise<unknown> },
  video: VideoModel, entry: WatchlistModel | undefined,
) {
  if (entry) return attempt(() => deps.remove(entry.id), 'Removed from Watch later', "Couldn't remove from Watch later")
  return attempt(() => deps.add({
    videoId: video.id, title: video.title, uploader: video.uploader, thumbnailUrl: video.thumbnailUrl,
    duration: video.duration, service: video.service, url: video.url,
  }), 'Added to Watch later', "Couldn't add to Watch later")
}

/**
 * One final choice per opened menu: entries stay tappable while the sheet slides away, and a second tap must not run
 * a second action.
 */
export function oneChoice(): (action: () => void) => void {
  let taken = false
  return action => {
    if (taken) return
    taken = true
    action()
  }
}

/** Says the download started only once it has */
export function startDownload(save: () => Promise<unknown>) {
  return attempt(save, 'Downloading to this device', "Couldn't start the download")
}

export interface WatchedDeps {
  client: QueryClient
  add: (payload: HistoryPayload) => Promise<unknown>
  remove: (id: number) => Promise<unknown>
}

/** The video's History entry as the server has it now */
async function historyEntry(client: QueryClient, videoId: string): Promise<HistoryModel | undefined> {
  const history = await client.fetchQuery({ queryKey: ['history'], queryFn: historyApi.getAll, staleTime: 0 })
  return history.find(h => h.videoId === videoId)
}

export async function setWatched(deps: WatchedDeps, video: VideoModel, watched: boolean) {
  const failed = watched ? "Couldn't mark as watched" : "Couldn't mark as unwatched"
  try {
    // The entry from before the change, with its resume position: Undo puts it back
    const before = await historyEntry(deps.client, video.id)
    if (watched) await deps.add(historyPayload(video, before))
    else if (before) await deps.remove(before.id)

    const undo = async () => {
      try {
        if (before) {
          await deps.add({ ...historyPayload(video, before), duration: before.duration, watchedSeconds: before.watchedSeconds })
        } else {
          const added = await historyEntry(deps.client, video.id)
          if (added) await deps.remove(added.id)
        }
      } catch (error) {
        showMessage(apiErrorMessage(error, "Couldn't undo"))
      }
    }
    showMessage(watched ? 'Marked as watched' : 'Marked as unwatched', { undo })
  } catch (error) {
    showMessage(apiErrorMessage(error, failed))
  }
}
