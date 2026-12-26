/** The shared play queue: data, actions and helpers */
import { isVisible } from '../../../utils/visibleVideos'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { queueApi } from '../../../api/client'
import { useConnectStore } from '../../../connect/useConnectStore'
import type { VideoModel } from '../../../types'
import type { ConnectVideo, QueueItem } from '../../../connect/types'

export const QUEUE_KEY = ['queue'] as const

/** What the server needs to know about a video to play it on any device */
export function toConnectVideo(video: Pick<VideoModel, 'id' | 'url' | 'title' | 'uploader' | 'thumbnailUrl' | 'duration' | 'service'>): ConnectVideo {
  return {
    videoId: video.id,
    url: video.service && video.service !== 'youtube' ? video.url : '',
    title: video.title,
    uploader: video.uploader,
    thumbnailUrl: video.thumbnailUrl,
    duration: Math.max(0, video.duration),
  }
}

/** Kept live by the device connection (ConnectProvider puts each new queue here) */
export function useQueue() {
  return useQuery({ queryKey: QUEUE_KEY, queryFn: queueApi.list, staleTime: 30_000 })
}

/** The remote's Next button: the first queued video, on the device that is playing */
export function useRemoteNext() {
  const { data: queue = [] } = useQueue()
  const activeDeviceId = useConnectStore(s => s.activeDeviceId)
  if (queue.length === 0 || !activeDeviceId) return null
  return { title: queue[0].video.title ?? '', play: () => { queueApi.next(activeDeviceId).catch(() => {}) } }
}

export function useQueueActions() {
  const client = useQueryClient()
  const set = (items: QueueItem[]) => client.setQueryData(QUEUE_KEY, items)
  const refresh = () => client.invalidateQueries({ queryKey: QUEUE_KEY })
  return {
    add: useMutation({
      mutationFn: ({ video, next }: { video: ConnectVideo; next?: boolean }) => queueApi.add(video, next),
      onSuccess: set,
    }),
    remove: useMutation({ mutationFn: queueApi.remove, onSettled: refresh }),
    clear: useMutation({ mutationFn: queueApi.clear, onSettled: refresh }),
  }
}

export interface UpNext {
  video: ConnectVideo
  fromQueue: boolean
  /** The queue entry, to take it off when it plays */
  itemId?: number
  /** Comes from Play all on a YouTube playlist (Watch page only, never the shared queue); `playlistIndex` is its position */
  playlistIndex?: number
  /** Autoplay only: the suggestions to go on to if this one turns out to be unavailable (#267) */
  fallbacks?: ConnectVideo[]
}

/** How many suggestions autoplay tries before it shows the error */
const SUGGESTIONS_TRIED = 3

/**
 * What plays after the current video: the first queued one, otherwise (with
 * autoplay on) the first related video that isn't this one, isn't watched
 * and isn't hidden by a setting (Shorts, members-only).
 */
export function pickUpNext(
  queue: QueueItem[],
  related: VideoModel[],
  options: {
    currentId: string; autoplay: boolean; hideShorts: boolean; hideMembersOnly?: boolean; hidden?: ReadonlySet<string>; isWatched: (id: string, duration: number) => boolean
    /** The next item of a playlist being played with Play all: after the queue, before autoplay, whatever the autoplay setting */
    playlistNext?: { video: ConnectVideo; index: number } | null
  },
): UpNext | null {
  const queued = queue.find(item => item.video.videoId !== options.currentId)
  if (queued) return { video: queued.video, fromQueue: true, itemId: queued.id }
  if (options.playlistNext) return { video: options.playlistNext.video, fromQueue: false, playlistIndex: options.playlistNext.index }
  if (!options.autoplay) return null
  const [first, ...fallbacks] = related.filter(v =>
    v.id !== options.currentId &&
    v.duration > 0 &&
    isVisible(v, { hideShorts: options.hideShorts, hideMembersOnly: !!options.hideMembersOnly }) &&
    !options.isWatched(v.id, v.duration) &&
    !options.hidden?.has(v.id))
    .slice(0, SUGGESTIONS_TRIED)
    .map(toConnectVideo)
  return first ? { video: first, fromQueue: false, fallbacks } : null
}
