/**
 * Songs and videos saved on this phone, to play with no connection.
 * See ./downloader.ts for how they get here and ./db.ts for where they're kept.
 */
import type { MusicTrack } from '../types'

export type OfflineKind = 'song' | 'video'

/**
 * queued: waiting its turn · preparing: the server is making the video file ·
 * downloading: coming to the phone · done: playable offline · failed: gave up
 */
export type OfflineStatus = 'queued' | 'preparing' | 'downloading' | 'done' | 'failed'

/** Video sizes offered; smaller takes less space */
export type VideoQuality = '720p' | '480p'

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
  /** Videos: the server's copy being made for this phone */
  serverDownloadId?: number
  /** Videos: how far the server got making the file */
  preparedBytes?: number
  /** Failed tries in a row */
  attempts: number
  /** Cover picture, so it shows with no connection */
  cover?: Blob
}

export const offlineKey = (owner: number, kind: OfflineKind, id: string) => `${owner}:${kind}:${id}`

export const isActive = (status: OfflineStatus) =>
  status === 'queued' || status === 'preparing' || status === 'downloading'
