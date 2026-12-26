/**
 * Keeps this device connected for Spotify-style device playback: listens to
 * the server's live events (other devices, what's playing, commands for
 * this device). With remote playback off in Settings the connection stays,
 * hidden from other devices, so that the queue and library stay live.
 */
import { useEffect, useState } from 'react'
import { useConnectStore } from './useConnectStore'
import { useDeviceActivity } from './useDeviceActivity'
import { logConnection, logConnectionEvent } from './connectionLog'
import { syncedValues } from './syncedValues'
import { openLoad, publishSnapshot } from './registry'
import { libraryNotices } from './libraryNotices'
import type { ConnectCommand, ConnectSnapshot } from './types'

const RETRY_MS = 10_000
const OFFLINE_AFTER_MS = 15_000

export default function ConnectProvider() {
  const enabled = useConnectStore(s => s.enabled)
  const deviceId = useConnectStore(s => s.deviceId)
  const deviceName = useConnectStore(s => s.deviceName)
  const deviceKind = useConnectStore(s => s.deviceKind)
  // Bumped to open a new connection after the browser gave up on one
  const [attempt, setAttempt] = useState(0)
  useDeviceActivity(enabled, deviceId)
  // Apart from the connection, which is remade on every reconnect and rename
  useEffect(() => libraryNotices.start(), [])

  useEffect(() => {
    if (typeof EventSource === 'undefined') return
    const store = useConnectStore.getState
    const params = new URLSearchParams({ deviceId, name: deviceName, kind: deviceKind })
    if (!enabled) params.set('playback', 'off')
    // Off: the store keeps showing no connection and no devices
    const setConnected = (connected: boolean) => { if (enabled) store().setConnected(connected) }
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
      setConnected(true)
    }
    source.onerror = () => {
      logConnection('connect error', { readyState: source.readyState })
      // The browser retries by itself after a dropped connection, but not
      // after an error answer (e.g. the server restarting): try again later
      if (source.readyState === EventSource.CLOSED) {
        setConnected(false)
        retry = setTimeout(reconnect, RETRY_MS)
        return
      }
      // A short blip shouldn't make the "Playing on…" bar flicker: only
      // count as offline if it isn't back within 15 seconds
      clearTimeout(offline)
      offline = setTimeout(() => setConnected(false), OFFLINE_AFTER_MS)
    }
    source.addEventListener('snapshot', event => {
      logConnectionEvent('snapshot')
      const snapshot = JSON.parse((event as MessageEvent).data) as ConnectSnapshot
      if (enabled) store().applySnapshot(snapshot)
      syncedValues.noticed(snapshot.valuesRevision)
      libraryNotices.noticed(snapshot.library)
      publishSnapshot(snapshot)
    })
    source.addEventListener('command', event => {
      logConnectionEvent('command')
      if (enabled) handleCommand(JSON.parse((event as MessageEvent).data) as ConnectCommand)
    })

    function handleCommand(command: ConnectCommand) {
      const { player, setPendingLoad } = store()
      if (command.type === 'load') {
        // The open player plays it if it's the same item; otherwise its feature opens it
        if (player?.(command)) return
        setPendingLoad({ videoId: command.video.videoId, position: command.position ?? null, play: command.play ?? true })
        openLoad(command)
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
      setConnected(false)
    }
  }, [enabled, deviceId, deviceName, deviceKind, attempt])

  return null
}
