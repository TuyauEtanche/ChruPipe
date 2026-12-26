/**
 * Keeps this device connected for Spotify-style device playback: listens to
 * the server's live events (other devices, what's playing, commands for
 * this device) while remote playback is on in Settings.
 */
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { QUEUE_KEY } from '../features/video/queue/queue'
import { useConnectStore } from './useConnectStore'
import { useDeviceActivity } from './useDeviceActivity'
import { logConnection, logConnectionEvent } from './connectionLog'
import { syncedValues } from './syncedValues'
import type { ConnectCommand, ConnectSnapshot } from './types'
import { forgetContext, playlistWatchPath } from '../features/video/playlist/playlistContext'
import { watchPath } from '../utils/playback'

const RETRY_MS = 10_000
const OFFLINE_AFTER_MS = 15_000

export default function ConnectProvider() {
  const enabled = useConnectStore(s => s.enabled)
  const deviceId = useConnectStore(s => s.deviceId)
  const deviceName = useConnectStore(s => s.deviceName)
  const deviceKind = useConnectStore(s => s.deviceKind)
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const navigateRef = useRef(navigate)
  navigateRef.current = navigate
  // Bumped to open a new connection after the browser gave up on one
  const [attempt, setAttempt] = useState(0)
  useDeviceActivity(enabled, deviceId)

  useEffect(() => {
    if (!enabled || typeof EventSource === 'undefined') return
    const store = useConnectStore.getState
    const params = new URLSearchParams({ deviceId, name: deviceName, kind: deviceKind })
    const source = new EventSource(`/api/connect/events?${params}`)
    let retry: ReturnType<typeof setTimeout> | undefined
    let offline: ReturnType<typeof setTimeout> | undefined

    const reconnect = () => {
      logConnection('connect retry')
      setAttempt(n => n + 1)
    }

    source.onopen = () => {
      clearTimeout(offline)
      logConnection('connect open')
      store().setConnected(true)
    }
    source.onerror = () => {
      logConnection('connect error', { readyState: source.readyState })
      // The browser retries by itself after a dropped connection, but not
      // after an error answer (e.g. the server restarting): try again later
      if (source.readyState === EventSource.CLOSED) {
        store().setConnected(false)
        retry = setTimeout(reconnect, RETRY_MS)
        return
      }
      // A short blip shouldn't make the "Playing on…" bar flicker: only
      // count as offline if it isn't back within 15 seconds
      clearTimeout(offline)
      offline = setTimeout(() => store().setConnected(false), OFFLINE_AFTER_MS)
    }
    source.addEventListener('snapshot', event => {
      logConnectionEvent('snapshot')
      const snapshot = JSON.parse((event as MessageEvent).data) as ConnectSnapshot
      store().applySnapshot(snapshot)
      syncedValues.noticed(snapshot.valuesRevision)
      // The queue is shared: show changes made on other devices right away
      if (snapshot.queue) queryClient.setQueryData(QUEUE_KEY, snapshot.queue)
    })
    source.addEventListener('command', event => {
      logConnectionEvent('command')
      handleCommand(JSON.parse((event as MessageEvent).data) as ConnectCommand)
    })

    function handleCommand(command: ConnectCommand) {
      const { player, setPendingLoad } = store()
      if (command.type === 'load') {
        // The open watch page plays it if it's the same video; otherwise open it
        if (player?.(command)) return
        setPendingLoad({ videoId: command.video.videoId, position: command.position ?? null, play: command.play ?? true })
        // A video that belongs to a Play all playlist keeps its playlist on this device too
        // The playlist was just (re)started on the other device: this browser's older copy must not win over its order
        if (command.playlist) forgetContext(command.playlist.id)
        navigateRef.current(command.playlist
          ? playlistWatchPath(command.video, command.playlist.id, command.playlist.index, command.playlist.resume)
          : watchPath({ id: command.video.videoId, url: command.video.url }))
        return
      }
      player?.(command)
    }

    // iPhones close the connection when you switch away; reconnect on return
    const onVisible = () => {
      if (document.visibilityState === 'visible' && source.readyState === EventSource.CLOSED) reconnect()
    }
    document.addEventListener('visibilitychange', onVisible)

    return () => {
      clearTimeout(retry)
      clearTimeout(offline)
      document.removeEventListener('visibilitychange', onVisible)
      source.close()
      store().setConnected(false)
    }
  }, [enabled, deviceId, deviceName, deviceKind, attempt, queryClient])

  return null
}
