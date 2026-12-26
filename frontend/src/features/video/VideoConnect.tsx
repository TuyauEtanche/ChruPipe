/**
 * The video side of playing on other devices: opens a video sent here and
 * keeps the shared queue current. Renders nothing. It goes before
 * ConnectProvider, so that it's registered when the connection opens.
 */
import { useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { onLoad, onSnapshot } from '../../connect/registry'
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
    return () => { undoLoad(); undoSnapshot() }
  }, [queryClient])

  return null
}
