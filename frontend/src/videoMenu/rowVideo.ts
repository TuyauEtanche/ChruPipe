/**
 * A Watch later, History or playlist row as the video the ⋮ menu works on.
 * The server says "youtube" (or nothing) for all of these whatever they are, so the service comes from the id:
 * a web link is another site, "movies:…" is a Movies & TV title, "<source>:<key>" is an archive video,
 * anything else is a YouTube id.
 */
import type { VideoModel } from '../types'
import { isMoviesId } from '../features/movies/ids'

export interface VideoRow {
  videoId: string
  title: string
  uploader: string
  thumbnailUrl: string
  duration: number
  url?: string
}

export function rowVideo(row: VideoRow): VideoModel {
  const link = /^https?:\/\//i.test(row.videoId)
  const service = link ? 'other' : isMoviesId(row.videoId) ? 'movies' : row.videoId.includes(':') ? 'archive' : 'youtube'
  return {
    id: row.videoId,
    title: row.title,
    uploader: row.uploader,
    uploaderUrl: '',
    thumbnailUrl: row.thumbnailUrl,
    duration: row.duration,
    viewCount: 0,
    uploadDate: '',
    isLive: false,
    url: row.url || (link ? row.videoId : service === 'youtube' ? `https://www.youtube.com/watch?v=${row.videoId}` : ''),
    service,
  }
}
