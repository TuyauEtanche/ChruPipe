/**
 * Play all for your own video playlists (Library). It uses the same per-session order as a YouTube playlist
 * (playlistContext.ts), so the Watch page plays it the same way and the Connect queue is not touched.
 */
import { toConnectVideo } from '../queue/queue'
import { rowVideo, type VideoRow } from '../../../videoMenu/rowVideo'
import { MAX_PLAYLIST_VIDEOS, shuffled, type PlaylistContext } from './playlistContext'

/**
 * The play order. Unlike a YouTube playlist, nothing is filtered by length or by the hide settings: these are videos
 * you put there, and a saved length of 0 only means it was not known. Archive videos are left out, because they play
 * on their own page, which cannot carry a playlist on.
 */
export function ownPlaylistContext(
  playlistId: number, name: string, rows: readonly VideoRow[], shuffle: boolean, random: () => number = Math.random,
): PlaylistContext {
  const videos = rows.map(rowVideo)
    .filter(v => v.service !== 'archive')
    .slice(0, MAX_PLAYLIST_VIDEOS)
    .map(v => {
      const video = toConnectVideo(v)
      // The server only keeps a shared order whose pictures are https links (or none)
      return { ...video, thumbnailUrl: video.thumbnailUrl?.startsWith('https://') ? video.thumbnailUrl : '' }
    })
  // "mine-" keeps these apart from YouTube's playlist ids
  return { id: `mine-${playlistId}`, title: name, uploader: '', videos: shuffle ? shuffled(videos, random) : videos }
}
