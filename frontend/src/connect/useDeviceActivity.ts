/**
 * Tells the server this device is in use, so that the other devices keep
 * offering it: the server leaves out one that has had no action and played
 * nothing for 2 hours.
 */
import { mutedByApp } from '../utils/leader'
import { useEffect } from 'react'
import { connectApi } from '../api/client'
import { anyActivity } from './registry'

export const PING_EVERY_MS = 5 * 60_000
export const RETRY_AFTER_MS = 30_000
const ACTIONS = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const

/** Music and podcasts play in an <audio> that isn't on the page, videos in one that is */
function somethingPlaying(): boolean {
  if (anyActivity()) return true
  return Array.from(document.querySelectorAll<HTMLMediaElement>('video, audio'))
    .some(element => !element.paused && !element.ended && !(element.muted && !mutedByApp(element)))
}

/** Watches for use of this device until the returned function is called */
export function watchDeviceActivity(deviceId: string): () => void {
  let last = -Infinity
  const ping = () => {
    if (Date.now() - last < PING_EVERY_MS) return
    last = Date.now()
    connectApi.active(deviceId).catch(() => {
      // Offline: try again at an action 30 s from now, not at every one
      last = Date.now() - PING_EVERY_MS + RETRY_AFTER_MS
    })
  }
  const onVisible = () => { if (document.visibilityState === 'visible') ping() }
  const options = { capture: true, passive: true }
  ACTIONS.forEach(name => window.addEventListener(name, ping, options))
  document.addEventListener('visibilitychange', onVisible)
  const timer = setInterval(() => { if (somethingPlaying()) ping() }, PING_EVERY_MS)
  return () => {
    clearInterval(timer)
    ACTIONS.forEach(name => window.removeEventListener(name, ping, options))
    document.removeEventListener('visibilitychange', onVisible)
  }
}

export function useDeviceActivity(enabled: boolean, deviceId: string) {
  useEffect(() => enabled ? watchDeviceActivity(deviceId) : undefined, [enabled, deviceId])
}
