import type { VideoModel } from '../../types'

export interface ArchiveSourceModel {
  id: string
  displayName: string
  avatarUrl: string
  vodCount: number
  latestDate?: string | null
  notOnArchive?: number
}

/** A VOD as a video card plus the archive-only details */
export interface ArchiveVodModel {
  video: VideoModel
  key: string
  originalTitle?: string | null
  platform?: string | null
  sizeBytes: number
  youtubeUrl?: string | null
  /** Only a YouTube upload with no archive file: the card opens YouTube. Everything else opens the archive file. */
  notOnArchive?: boolean
  /** Files stitched into this entry (restarts and parts of one broadcast); 1 or missing = a normal file */
  parts?: number
}

/** One file of a stitched entry on the combined timeline */
export interface ArchiveChainPart {
  key: string
  offsetSec: number
  durationSec: number
  /** Permanent link to this file */
  publicUrl?: string | null
}

export interface ArchivePlayModel {
  url: string
  expiresAt: number
  vod: ArchiveVodModel
  /** HLS playlist for Safari/iOS (token in the link); the MP4 in `url` stays the fallback */
  hlsUrl?: string | null
  /** Permanent unsigned archive link, the one to share (the signed `url` is for playing only) */
  publicUrl?: string | null
  /** Set for a stitched entry (2+ files): plays only as HLS (hls.js where the browser has no native HLS) */
  chain?: ArchiveChainPart[] | null
}
