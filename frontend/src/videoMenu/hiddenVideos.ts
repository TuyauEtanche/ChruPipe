/**
 * Videos this profile hid from its suggestions. Only suggestion screens filter by it (Home, Subscriptions, Popular,
 * Related and autoplay); search, channels, playlists and the queue show everything.
 */
import { useMemo } from 'react'
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { apiErrorMessage, hiddenVideoApi } from '../api/client'
import { showMessage } from '../components/ui/snackbarStore'
import { useVisibleVideos } from '../components/video/VideoGrid'
import type { VideoModel } from '../types'

export const HIDDEN_VIDEOS_KEY = ['hidden-videos'] as const
export const HIDDEN_IDS_KEY = ['hidden-videos', 'ids'] as const

const NONE: ReadonlySet<string> = new Set()

export function idsSettled(query: { data?: string[]; isError: boolean; fetchStatus: string }): boolean {
  // Offline, the request waits for the network: don't hold the page for it
  return !!query.data || query.isError || query.fetchStatus === 'paused'
}

/** `ready` once the list is in, or can't be had: then everything shows */
export function useHiddenIds() {
  const { data, isError, fetchStatus } = useQuery({
    queryKey: HIDDEN_IDS_KEY, queryFn: hiddenVideoApi.ids, staleTime: 60_000, retry: 1,
  })
  const ids = useMemo(() => (data ? new Set(data) : NONE), [data])
  return { ids, ready: idsSettled({ data, isError, fetchStatus }) }
}

export function withoutHidden(videos: VideoModel[], ids: ReadonlySet<string>): VideoModel[] {
  return ids.size === 0 ? videos : videos.filter(v => !ids.has(v.id))
}

/** For suggestion screens: the Settings filters and the hidden list */
export function useSuggestedVideos(videos: VideoModel[] | undefined) {
  const visible = useVisibleVideos(videos)
  const { ids, ready } = useHiddenIds()
  return { videos: withoutHidden(visible, ids), ready }
}

/** Changes the cached ids at once, then the server; a failure puts that one id back as it was */
async function change(client: QueryClient, videoId: string, hide: boolean, request: () => Promise<unknown>) {
  const set = (hidden: boolean) => client.setQueryData<string[]>(HIDDEN_IDS_KEY, old => {
    const others = (old ?? []).filter(id => id !== videoId)
    return hidden ? [...others, videoId] : others
  })
  await client.cancelQueries({ queryKey: HIDDEN_IDS_KEY })
  const was = !!client.getQueryData<string[]>(HIDDEN_IDS_KEY)?.includes(videoId)
  set(hide)
  try {
    await request()
  } catch (error) {
    set(was)
    throw error
  } finally {
    void client.invalidateQueries({ queryKey: HIDDEN_VIDEOS_KEY })
  }
}

export async function unhideVideo(client: QueryClient, videoId: string) {
  try {
    await change(client, videoId, false, () => hiddenVideoApi.unhide(videoId))
  } catch (error) {
    showMessage(apiErrorMessage(error, "Couldn't show the video again"))
  }
}

/** Hides, with Undo. It works after the card and the menu are gone. History is left alone. */
export async function hideVideo(client: QueryClient, video: Pick<VideoModel, 'id' | 'title' | 'uploader' | 'thumbnailUrl'>) {
  try {
    await change(client, video.id, true, () => hiddenVideoApi.hide({
      videoId: video.id, title: video.title, uploader: video.uploader, thumbnailUrl: video.thumbnailUrl,
    }))
    showMessage('Video hidden', { undo: () => unhideVideo(client, video.id) })
  } catch (error) {
    showMessage(apiErrorMessage(error, "Couldn't hide the video"))
  }
}

/** The menu's "Show in suggestions again": nothing else on screen changes, so say it happened */
export async function showInSuggestionsAgain(client: QueryClient, videoId: string) {
  try {
    await change(client, videoId, false, () => hiddenVideoApi.unhide(videoId))
    showMessage('Video can be suggested again')
  } catch (error) {
    showMessage(apiErrorMessage(error, "Couldn't show the video again"))
  }
}

export function useHideVideo() {
  const client = useQueryClient()
  return (video: VideoModel) => hideVideo(client, video)
}

export function useUnhideVideo() {
  const client = useQueryClient()
  return (videoId: string) => unhideVideo(client, videoId)
}
