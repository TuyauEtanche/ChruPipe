/**
 * Connects the watch page's <video> to device playback: reports what it
 * plays (so other devices can show and control it) and carries out commands
 * from other devices. Starting playback here makes this the active device.
 */
import { useCallback, useEffect, useRef, type RefObject } from 'react'
import { connectApi } from '../api/client'
import { useConnectStore } from './useConnectStore'
import { mutedByApp, startPlaying, stopPlaying } from '../utils/leader'
import { viewerPause, viewerPlay, viewerSeek } from '../utils/viewerIntent'
import type { ConnectCommand, ConnectVideo } from './types'

const REPORT_EVERY_MS = 5_000
/** Handed-over playback that hasn't moved by then is reloaded */
const STUCK_AFTER_MS = 8_000
/** Links older than this are refreshed before playing a handed-over video */
const STALE_STREAM_MS = 10 * 60_000
/** At most one automatic reload per minute, so a broken video can't loop */
const RELOAD_SPACING_MS = 60_000

interface Options {
  videoRef: RefObject<HTMLMediaElement>
  /** Changes when the <video> element is replaced (quality/audio switch) */
  videoElementKey: string | number | undefined
  /** What's on this page, or null until it's loaded */
  video: ConnectVideo | null
  captions: { on: boolean; set: (on: boolean) => void } | null
  /** Rebuild the player from fresh links at a position */
  reload?: (position: number, play: boolean) => void
  /** How long ago this page fetched its video links */
  streamAgeMs?: () => number
  /** Where the video is, or is about to go once it has loaded; null until its saved position is known */
  place?: () => number | null
}

export function usePlayerBridge({ videoRef, videoElementKey, video, captions, reload, streamAgeMs, place }: Options) {
  const enabled = useConnectStore(s => s.enabled)
  const deviceId = useConnectStore(s => s.deviceId)
  const blockedRef = useRef(false)
  const videoInfo = useRef(video)
  videoInfo.current = video
  const captionsRef = useRef(captions)
  captionsRef.current = captions
  const reloadRef = useRef(reload)
  reloadRef.current = reload
  const ageRef = useRef(streamAgeMs)
  ageRef.current = streamAgeMs
  const placeRef = useRef(place)
  placeRef.current = place
  const watchdog = useRef<ReturnType<typeof setTimeout>>()
  const lastReload = useRef(0)
  const reported = useRef(false)

  /** Reload from fresh links, unless that was just tried */
  const reloadAt = useCallback((position: number, play: boolean) => {
    if (!reloadRef.current || Date.now() - lastReload.current < RELOAD_SPACING_MS) return false
    lastReload.current = Date.now()
    clearTimeout(watchdog.current)
    reloadRef.current(position, play)
    return true
  }, [])

  /**
   * After a play sent from another device: if the video still hasn't moved
   * on 8 s later (stuck loading), rebuild the player from fresh links.
   */
  const watchProgress = useCallback((target: number) => {
    clearTimeout(watchdog.current)
    watchdog.current = setTimeout(() => {
      const element = videoRef.current
      if (!element || element.paused) return
      if (element.currentTime < target + 0.5) reloadAt(target, true)
    }, STUCK_AFTER_MS)
  }, [reloadAt, videoRef])
  useEffect(() => () => clearTimeout(watchdog.current), [])

  const report = useCallback((takeOver: boolean) => {
    const element = videoRef.current
    const info = videoInfo.current
    if (!enabled || !element || !info) return
    const known = placeRef.current?.()
    reported.current = true
    connectApi.report(deviceId, {
      video: info,
      ...(known === null ? { starting: true } : {}),
      position: known != null ? known : Number.isFinite(element.currentTime) ? element.currentTime : 0,
      playing: !element.paused && !element.ended,
      volume: element.volume,
      muted: element.muted && !mutedByApp(element),
      captions: captionsRef.current?.on ?? false,
      blocked: blockedRef.current,
      speed: element.playbackRate,
    }, takeOver).catch(() => { /* offline: the next report catches up */ })
  }, [enabled, deviceId, videoRef])

  // The watch page closed: this device no longer has a video. Decided a moment later, because another watch
  // page, or a video on its way here, may be taking over
  useEffect(() => () => {
    if (!reported.current) return
    setTimeout(() => {
      const { enabled: on, player, pendingLoad, deviceId: id } = useConnectStore.getState()
      if (!on || player || pendingLoad) return
      connectApi.report(id, {
        video: null, position: 0, playing: false, volume: 1, muted: false, captions: false, blocked: false,
      }, false).catch(() => {})
    }, 0)
  }, [])

  /**
   * Starts playback sent from another device. Browsers (Safari on iPhone in
   * particular) only allow sound right after a tap on the page, and this
   * comes from the server a moment after the tap on the other device. If
   * sound is refused, play muted (always allowed) and ask for one tap, so
   * the video still continues instead of sitting paused.
   */
  const tryPlay = useCallback((element: HTMLMediaElement) => {
    const notAllowed = (error: unknown) => (error as { name?: string })?.name === 'NotAllowedError'
    startPlaying(element).catch((error: unknown) => {
      if (!notAllowed(error)) return
      element.muted = true
      startPlaying(element)
        .then(() => useConnectStore.getState().setNeedsTapForSound(true))
        .catch(() => {
          blockedRef.current = true
          report(true)
        })
    })
  }, [report])

  // Report on every change, and every 5 s while playing
  useEffect(() => {
    const element = videoRef.current
    if (!enabled || !element) return
    let volumeTimer: ReturnType<typeof setTimeout> | undefined
    const onPlay = () => {
      blockedRef.current = false
      useConnectStore.getState().setPausedBy(null)
      report(true)
    }
    const onChange = () => report(false)
    const onVolume = () => {
      if (!element.muted && useConnectStore.getState().needsTapForSound) useConnectStore.getState().setNeedsTapForSound(false)
      clearTimeout(volumeTimer)
      volumeTimer = setTimeout(onChange, 300)
    }
    element.addEventListener('play', onPlay)
    element.addEventListener('pause', onChange)
    element.addEventListener('seeked', onChange)
    element.addEventListener('ended', onChange)
    element.addEventListener('ratechange', onChange)
    element.addEventListener('volumechange', onVolume)
    const timer = setInterval(() => { if (!element.paused) report(false) }, REPORT_EVERY_MS)
    if (!element.paused) report(true)
    return () => {
      clearTimeout(volumeTimer)
      clearInterval(timer)
      element.removeEventListener('play', onPlay)
      element.removeEventListener('pause', onChange)
      element.removeEventListener('seeked', onChange)
      element.removeEventListener('ended', onChange)
      element.removeEventListener('ratechange', onChange)
      element.removeEventListener('volumechange', onVolume)
    }
  }, [enabled, videoElementKey, report, videoRef])

  // Also when a video opens, before it plays: moved to another device now, it's this one that goes
  const videoId = video?.videoId
  useEffect(() => { report(false) }, [captions?.on, videoId, videoElementKey, report])
  useEffect(() => {
    const { pausedBy, setPausedBy } = useConnectStore.getState()
    if (pausedBy && videoId && pausedBy.videoId !== videoId) setPausedBy(null)
  }, [videoId])

  // Carry out commands from other devices
  useEffect(() => {
    if (!enabled) return
    const handler = (command: ConnectCommand): boolean => {
      const element = videoRef.current
      if (command.type === 'load') {
        if (!element || command.video.videoId !== videoInfo.current?.videoId) return false
        const target = command.position ?? element.currentTime
        // This page has been open a while: its links may have expired
        if ((ageRef.current?.() ?? 0) > STALE_STREAM_MS && reloadAt(target, command.play !== false)) return true
        element.currentTime = target
        if (command.play === false) stopPlaying(element, { meant: true })
        else { tryPlay(element); watchProgress(target) }
        return true
      }
      if (!element) return true
      switch (command.type) {
        case 'play': viewerPlay(element, () => { tryPlay(element); watchProgress(element.currentTime) }); break
        case 'pause': {
          const videoId = videoInfo.current?.videoId
          useConnectStore.getState().setPausedBy(command.by && videoId ? { deviceId: command.by, videoId } : null)
          // With `by`, another device started something: nobody asked this video to pause
          if (command.by) stopPlaying(element, { meant: true })
          else viewerPause(element)
          break
        }
        case 'stop': viewerPause(element); break
        case 'seek': viewerSeek(element, Math.max(0, command.position)); break
        case 'skip': viewerSeek(element, Math.max(0, element.currentTime + command.delta)); break
        case 'volume':
          element.volume = Math.min(1, Math.max(0, command.volume))
          // Unmuting without a tap here would make the browser pause it
          if (!useConnectStore.getState().needsTapForSound && !mutedByApp(element)) element.muted = false
          break
        case 'captions': captionsRef.current?.set(command.captions); break
      }
      return true
    }
    useConnectStore.getState().setPlayer(handler)
    return () => {
      if (useConnectStore.getState().player === handler) useConnectStore.getState().setPlayer(null)
    }
  }, [enabled, tryPlay, videoRef, reloadAt, watchProgress])

  /**
   * A video sent here from another device: once the player has loaded it,
   * go to the position it was at and play (or stay paused).
   */
  const applyPendingLoad = useCallback(() => {
    const element = videoRef.current
    const { pendingLoad, setPendingLoad } = useConnectStore.getState()
    if (!element || !pendingLoad || pendingLoad.videoId !== videoInfo.current?.videoId) return
    setPendingLoad(null)
    if (pendingLoad.position != null) element.currentTime = pendingLoad.position
    if (pendingLoad.play) {
      tryPlay(element)
      watchProgress(pendingLoad.position ?? element.currentTime)
    } else stopPlaying(element, { meant: true })
  }, [tryPlay, videoRef, watchProgress])

  return { applyPendingLoad }
}

/** Whether a video sent from another device brings its own start position */
export function hasPendingPosition(videoId: string): boolean {
  const pending = useConnectStore.getState().pendingLoad
  return Boolean(pending && pending.videoId === videoId && pending.position != null)
}
