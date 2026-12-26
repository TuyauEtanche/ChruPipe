/**
 * Keeping the reader's place on Home: what to do when the background feed
 * refresh finishes, and what to remember so a page reload comes back to the
 * same video.
 */
import type { VideoModel } from '../../../types'

/** Close enough to the top that new videos can simply appear */
export const AT_TOP_PX = 100

/** Whether [fresh] (the newest first page) has a video that isn't loaded yet */
export function hasNewVideos(loaded: VideoModel[], fresh: VideoModel[]): boolean {
  const known = new Set(loaded.map(v => v.id))
  return fresh.some(v => !known.has(v.id))
}

export interface HomePlace {
  /** Profile that was reading */
  userId: number
  /** Pages loaded */
  pages: number
  recency: string
  /** First video on screen, and how far its top is from the top of the view */
  videoId: string
  /** Where it was in the list, used if it has left the list since */
  index: number
  offset: number
}

const KEY = 'chrupipe-home-place'
const MAX_PAGES = 25

export function savePlace(place: HomePlace | null, storage: Storage = sessionStorage) {
  try {
    if (place) storage.setItem(KEY, JSON.stringify(place))
    else storage.removeItem(KEY)
  } catch { /* private mode or full: a reload just starts at the top */ }
}

/** The saved place, if it is this profile's */
export function readPlace(userId: number, storage: Storage = sessionStorage): HomePlace | null {
  try {
    const p = JSON.parse(storage.getItem(KEY) ?? 'null') as Partial<HomePlace> | null
    if (!p || p.userId !== userId || typeof p.videoId !== 'string' || typeof p.offset !== 'number'
      || typeof p.pages !== 'number' || typeof p.index !== 'number') return null
    return {
      userId, videoId: p.videoId, index: p.index, offset: p.offset,
      pages: Math.min(p.pages, MAX_PAGES), recency: String(p.recency),
    }
  } catch {
    return null
  }
}
