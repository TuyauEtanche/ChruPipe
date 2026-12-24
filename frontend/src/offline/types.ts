/**
 * Songs and videos saved on this device, to play with no connection.
 * See ./downloader.ts for how they get here and ./db.ts for where they're kept.
 */
import type { MusicTrack } from '../types'
import type { SponsorCategory } from '../store/useAppStore'

export type OfflineKind = 'song' | 'video'

/**
 * queued: waiting its turn · preparing: the server is making the video file ·
 * downloading: coming to the phone · done: playable offline · failed: gave up
 */
export type OfflineStatus = 'queued' | 'preparing' | 'downloading' | 'done' | 'failed'

/** Video sizes offered; smaller takes less space */
export type VideoQuality = '720p' | '480p'

/**
 * Song sizes offered: normal is YouTube's usual AAC (about 128 kbps, 1 MB a
 * minute); saver its smallest AAC (about 48 kbps) when it has one
 */
export type SongQuality = 'normal' | 'saver'

/** A SponsorBlock segment kept with a saved item, in seconds */
export interface StoredSegment {
  start: number
  end: number
  category: SponsorCategory
}

export interface OfflineItem {
  /** `${owner}:${kind}:${id}`, see offlineKey() */
  key: string
  kind: OfflineKind
  /** YouTube id */
  id: string
  /** Profile (user id) that saved it: each profile has its own downloads */
  owner: number
  title: string
  /** Artist for songs, channel for videos */
  artist: string
  /** Seconds */
  duration: number
  thumbnailUrl: string
  /** The song as the music player knows it */
  track?: MusicTrack
  /** Videos: size asked for */
  quality?: VideoQuality
  /** Songs: size asked for (normal when missing) */
  songQuality?: SongQuality
  status: OfflineStatus
  /** Why it failed, in everyday words */
  error?: string
  /** Bytes on the phone so far */
  bytes: number
  /** Size of the whole file; 0 while unknown */
  total: number
  /** Number of pieces stored (see db.ts) */
  pieces: number
  mimeType: string
  addedAt: number
  finishedAt?: number
  /** Videos: the server's copy being made for this device */
  serverDownloadId?: number
  /** Videos: how far the server got making the file */
  preparedBytes?: number
  /** Videos: how much the server has to fetch in all; unset while unknown */
  preparedTotal?: number
  /** Failed tries in a row */
  attempts: number
  /** Its cover picture is on the phone too (readCover() in db.ts), so it shows with no connection */
  hasCover?: boolean
  /**
   * Before 2.44.2 the cover was kept here. Only db.ts reads it, to move it
   * out: never put a Blob in an item (see "Covers" in db.ts)
   */
  cover?: Blob
  /** Songs: saved on its own (from its menu), not only as part of a list */
  alone?: boolean
  /** Songs: where it came from. 'podcast' = an episode (shown under Podcasts, not Songs) */
  source?: 'podcast'
  /** Episodes: saved by the "download new episodes" rule, not by hand. Only these are removed automatically. */
  auto?: boolean
  /** SponsorBlock segments (every category), so they can be skipped with no connection. Unset: not fetched yet */
  segments?: StoredSegment[]
  /** When `segments` were fetched (ms) */
  segmentsAt?: number
}

/** An album or playlist saved on the phone: its songs are OfflineItems */
export interface OfflineList {
  /** `${owner}:list:${id}` */
  key: string
  owner: number
  /** Where it came from in the app, e.g. /music/playlist/3 (also its identity) */
  id: string
  /** "Album", "Playlist", "Your playlist", "Artist" */
  label: string
  title: string
  /** Its songs, in order */
  trackIds: string[]
  addedAt: number
}

export const listKey = (owner: number, id: string) => `${owner}:list:${id}`

export const offlineKey = (owner: number, kind: OfflineKind, id: string) => `${owner}:${kind}:${id}`

export const isActive = (status: OfflineStatus) =>
  status === 'queued' || status === 'preparing' || status === 'downloading'
