/**
 * "Play all" for a YouTube playlist: the order to play in, kept for the browser session and used only by the
 * Watch page. It never touches the shared Connect queue (issue #95). Kept in one file so the behaviour can change in one place.
 */
import { toConnectVideo } from '../queue/queue'
import type { ConnectVideo } from '../../../connect/types'
import type { VideoModel } from '../../../types'
import { watchPath } from '../../../utils/playback'
import { playlistContextApi } from '../../../api/client'

/** Most videos taken from one playlist for Play all */
export const MAX_PLAYLIST_VIDEOS = 300

export interface PlaylistContext {
  id: string
  title: string
  /** The channel that made the playlist, for the heading */
  uploader: string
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
  id: string, title: string, uploader: string, videos: VideoModel[], shuffle: boolean, random: () => number = Math.random,
): PlaylistContext {
  const playable = videos.filter(v => v.duration > 0 && !v.isLive).slice(0, MAX_PLAYLIST_VIDEOS).map(toConnectVideo)
  return { id, title, uploader, videos: shuffle ? shuffled(playable, random) : playable }
}

export function saveContext(ctx: PlaylistContext, store: Store = sessionStorage) {
  try { store.setItem(storageKey(ctx.id), JSON.stringify(ctx)) } catch { /* storage full or blocked: Play all just won't continue */ }
}

/** Drops this browser's copy, so the next [fetchContext] takes the server's (the newest order) */
export function forgetContext(id: string, store: Pick<Storage, 'removeItem'> = sessionStorage) {
  try { store.removeItem(storageKey(id)) } catch { /* nothing to forget */ }
}

export function loadContext(id: string, store: Store = sessionStorage): PlaylistContext | null {
  try {
    const raw = store.getItem(storageKey(id))
    if (!raw) return null
    const ctx = JSON.parse(raw) as PlaylistContext
    return ctx?.id === id && Array.isArray(ctx.videos) ? ctx : null
  } catch { return null }
}

/** Also keeps the order on the server (best effort), so a device this playlist is handed to can fetch it */
export function shareContext(ctx: PlaylistContext) {
  void playlistContextApi.save(ctx).catch(() => { /* the other device then plays on without the playlist */ })
}

/** The order for [id]: this browser's copy, else the server's (cached here from then on). Null when there is none. */
export async function fetchContext(
  id: string, store: Store = sessionStorage, get: (id: string) => Promise<PlaylistContext> = playlistContextApi.get,
): Promise<PlaylistContext | null> {
  const here = loadContext(id, store)
  if (here) return here
  try {
    const ctx = await get(id)
    if (ctx?.id !== id || !Array.isArray(ctx.videos)) return null
    saveContext(ctx, store)
    return ctx
  } catch { return null }
}

/**
 * Where the playing video is in the list: the address's [index] when it matches, else the video looked up by id.
 * When a queued video interrupted the playlist ([resume]), the playing video is not in the list and [index] is the last
 * playlist item played. -1 when unknown.
 */
export function playlistPosition(ctx: PlaylistContext | null, currentId: string, index: number, resume = false): number {
  if (!ctx) return -1
  if (ctx.videos[index]?.videoId === currentId) return index
  const found = ctx.videos.findIndex(v => v.videoId === currentId)
  if (found >= 0) return found
  return resume && index >= 0 && index < ctx.videos.length ? index : -1
}

/** The playlist's heading, as YouTube words it: "Title · Channel · 3/25" (video 3 of 25) */
export function playlistHeading(ctx: PlaylistContext, position: number): string {
  const count = `${Math.min(Math.max(position + 1, 1), ctx.videos.length)}/${ctx.videos.length}`
  return [ctx.title, ctx.uploader, count].filter(Boolean).join(' · ')
}

/**
 * The playlist item after [currentId]; null at the end or when the video is not in the list (unless [resume]:
 * a queued video was played in the middle of the playlist, which then carries on where it stopped).
 */
export function playlistNext(
  ctx: PlaylistContext | null, currentId: string, index: number, resume = false,
): { video: ConnectVideo; index: number } | null {
  if (!ctx) return null
  const at = playlistPosition(ctx, currentId, index, resume)
  if (at < 0) return null
  const next = ctx.videos[at + 1]
  return next ? { video: next, index: at + 1 } : null
}

/** The Watch address for a playlist item */
export function playlistWatchPath(video: { videoId: string; url?: string }, listId: string, index: number, resume = false): string {
  const path = watchPath({ id: video.videoId, url: video.url || undefined })
  return `${path}${path.includes('?') ? '&' : '?'}list=${encodeURIComponent(listId)}&index=${index}${resume ? '&resume=1' : ''}`
}
