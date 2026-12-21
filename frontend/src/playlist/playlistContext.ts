/**
 * "Play all" for a YouTube playlist: the order to play in, kept for the browser session and used only by the
 * Watch page. It never touches the shared Connect queue (issue #95). Kept in one file so the behaviour can change in one place.
 */
import { toConnectVideo } from '../connect/queue'
import type { ConnectVideo } from '../connect/types'
import type { VideoModel } from '../types'
import { watchPath } from '../utils/playback'

/** Most videos taken from one playlist for Play all */
export const MAX_PLAYLIST_VIDEOS = 300

export interface PlaylistContext {
  id: string
  title: string
  /** Videos in the order they play (shuffled once, when Shuffle started) */
  videos: ConnectVideo[]
}

type Store = Pick<Storage, 'getItem' | 'setItem'>
const storageKey = (id: string) => `chrupipe.playlist-context.${id}`

/** A uniform random order (Fisher-Yates); [random] is injectable for tests */
export function shuffled<T>(items: readonly T[], random: () => number = Math.random): T[] {
  const out = [...items]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

/** The play order for a playlist: live streams (no length) are left out, the rest keep YouTube's order or are shuffled */
export function buildContext(
  id: string, title: string, videos: VideoModel[], shuffle: boolean, random: () => number = Math.random,
): PlaylistContext {
  const playable = videos.filter(v => v.duration > 0 && !v.isLive).slice(0, MAX_PLAYLIST_VIDEOS).map(toConnectVideo)
  return { id, title, videos: shuffle ? shuffled(playable, random) : playable }
}

export function saveContext(ctx: PlaylistContext, store: Store = sessionStorage) {
  try { store.setItem(storageKey(ctx.id), JSON.stringify(ctx)) } catch { /* storage full or blocked: Play all just won't continue */ }
}

export function loadContext(id: string, store: Store = sessionStorage): PlaylistContext | null {
  try {
    const raw = store.getItem(storageKey(id))
    if (!raw) return null
    const ctx = JSON.parse(raw) as PlaylistContext
    return ctx?.id === id && Array.isArray(ctx.videos) ? ctx : null
  } catch { return null }
}

/**
 * The playlist item after [currentId]. [index] is the position from the address; when it does not match the
 * playing video (a stale link), the video is looked up by id. Null at the end or when the video is not in the list.
 */
export function playlistNext(
  ctx: PlaylistContext | null, currentId: string, index: number,
): { video: ConnectVideo; index: number } | null {
  if (!ctx) return null
  const at = ctx.videos[index]?.videoId === currentId ? index : ctx.videos.findIndex(v => v.videoId === currentId)
  if (at < 0) return null
  const next = ctx.videos[at + 1]
  return next ? { video: next, index: at + 1 } : null
}

/** The Watch address for a playlist item */
export function playlistWatchPath(video: { videoId: string; url?: string }, listId: string, index: number): string {
  const path = watchPath({ id: video.videoId, url: video.url || undefined })
  return `${path}${path.includes('?') ? '&' : '?'}list=${encodeURIComponent(listId)}&index=${index}`
}
