/**
 * Putting a video in a playlist and taking it out. Each says how it went; the check marks come from the server, so a
 * failed change leaves them as they were.
 */
import type { QueryClient } from '@tanstack/react-query'
import { apiErrorMessage, playlistApi } from '../../api/client'

export interface PlaylistVideo {
  videoId: string
  title: string
  uploader: string
  thumbnailUrl: string
  duration: number
  url?: string
  service?: string
}

export interface PlaylistResult { text: string; error?: boolean; /** A new playlist now exists, whether or not the video got in */ created?: boolean }

/** Counts, contents and check marks, after a change. Resolves once what is on screen has been read again. */
function refresh(client: QueryClient, playlistId: number) {
  return Promise.all([
    client.invalidateQueries({ queryKey: ['playlist', playlistId] }),
    client.invalidateQueries({ queryKey: ['playlists'] }),
  ])
}

/** `itemIds` are the video's entries in the playlist: none adds it, otherwise every one of them goes */
export async function togglePlaylist(
  client: QueryClient, playlist: { id: number; name: string }, itemIds: number[], video: PlaylistVideo,
): Promise<PlaylistResult> {
  const removing = itemIds.length > 0
  try {
    if (removing) for (const itemId of itemIds) await playlistApi.removeVideo(playlist.id, itemId)
    else await playlistApi.addVideo(playlist.id, video)
    return { text: removing ? `Removed from ${playlist.name}` : `Added to ${playlist.name}` }
  } catch (error) {
    return { text: apiErrorMessage(error, removing ? "Couldn't remove from the playlist" : "Couldn't add to the playlist"), error: true }
  } finally {
    await refresh(client, playlist.id)
  }
}

export async function createAndAdd(client: QueryClient, name: string, video: PlaylistVideo): Promise<PlaylistResult> {
  let id: number
  try {
    id = (await playlistApi.create({ name })).id
  } catch (error) {
    return { text: apiErrorMessage(error, "Couldn't make the playlist"), error: true }
  }
  return { ...await togglePlaylist(client, { id, name }, [], video), created: true }
}
