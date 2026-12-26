/**
 * The video side of playing on other devices: opens a video sent here, keeps
 * the shared queue current and refreshes the video library when another
 * device changed it. Renders nothing. It goes before
 * ConnectProvider, so that it's registered when the connection opens.
 */
import { useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { onLibraryChange, onLoad, onSnapshot } from '../../connect/registry'
import { HIDDEN_KEY } from './popular/hidden'
import { HIDDEN_VIDEOS_KEY } from '../../videoMenu/hiddenVideos'
import { QUEUE_KEY } from './queue/queue'
import { forgetContext, playlistWatchPath } from './playlist/playlistContext'
import { watchPath } from '../../utils/playback'

export default function VideoConnect() {
  const navigate = useNavigate()
  const navigateRef = useRef(navigate)
  navigateRef.current = navigate
  const queryClient = useQueryClient()

  useEffect(() => {
    const undoLoad = onLoad(command => {
      // A video that belongs to a Play all playlist keeps its playlist on this device too
      // The playlist was just (re)started on the other device: this browser's older copy must not win over its order
      if (command.playlist) forgetContext(command.playlist.id)
      navigateRef.current(command.playlist
        ? playlistWatchPath(command.video, command.playlist.id, command.playlist.index, command.playlist.resume)
        : watchPath({ id: command.video.videoId, url: command.video.url }))
    })
    // The queue is shared: show changes made on other devices right away
    const undoSnapshot = onSnapshot(snapshot => {
      if (snapshot.queue) queryClient.setQueryData(QUEUE_KEY, snapshot.queue)
    })
    const refresh = (...keys: (readonly unknown[])[]) =>
      keys.forEach(queryKey => { void queryClient.invalidateQueries({ queryKey }) })
    // Not fetched again now, so nothing is re-ranked under the reader's finger
    const stale = (queryKey: readonly unknown[]) => { void queryClient.invalidateQueries({ queryKey, refetchType: 'none' }) }
    const undoLibrary = [
      onLibraryChange('history', () => { refresh(['history']); stale(['home-feed']) }),
      onLibraryChange('watchlist', () => refresh(['watchlist'])),
      onLibraryChange('playlists', () => refresh(['playlists'], ['playlist'])),
      onLibraryChange('subscriptions', () => { refresh(['subscriptions'], ['feed'], ['feed-status']); stale(['home-feed']) }),
      onLibraryChange('popularHidden', () => { refresh(HIDDEN_KEY); stale(['trending']) }),
      onLibraryChange('hiddenVideos', () => refresh(HIDDEN_VIDEOS_KEY)),
    ]
    return () => { undoLoad(); undoSnapshot(); undoLibrary.forEach(undo => undo()) }
  }, [queryClient])

  return null
}
