/**
 * useWatchProgress: resume position and progress saving for a <video>.
 * Used by the Watch page and the Archive player.
 *
 *  - Restores the last saved position from History, once per video.
 *  - Saves it every 5 seconds while playing, and right away when pausing,
 *    when the video ends, when leaving the page or switching apps (so
 *    stopping at 4:33 doesn't come back as 4:30 or less).
 *  - A save of a position reached a while ago says how old it is, so a tab
 *    left paused doesn't undo what another device watched since.
 *  - Adds the video to History when it first loads (watchedSeconds -1 = "just
 *    opened": the server keeps any saved position instead of resetting it).
 */
import { useCallback, useEffect, useRef, type MutableRefObject, type RefObject } from 'react'
import { useAddToHistory, useHistory } from './index'
import { isFinished } from '../features/podcast/episodeProgress'
import { markPodcastEpisodeWatched } from '../features/podcast/autoCleanup'
import { hasPendingPosition } from '../connect/usePlayerBridge'
import type { HistoryModel } from '../types'

/** A position reached longer ago than this is sent with its age */
const OLD_POSITION_MS = 5_000

export interface WatchProgressInfo {
  /** The History videoId */
  key: string
  title: string
  uploader: string
  thumbnailUrl: string
  /** Seconds; 0 or less when not known yet */
  duration: number
  service: string
  /** Stored with the History entry (e.g. the page's link for non-YouTube services) */
  url?: string
}

export interface WatchProgressOptions {
  /**
   * Position to apply once the <video> has loaded its metadata: the page's
   * onLoadedMetadata handler reads it. Set here when History is fetched
   * before the video element is ready.
   */
  pendingPositionRef: MutableRefObject<number | null>
  /** Changes whenever the <video> element is rebuilt (listeners are re-attached) */
  elementKey: string | undefined
  /** Changes when the playback source changes (resume is tried again for the same video once only) */
  sourceKey: string | undefined
  /** Finds the saved position when it isn't simply the entry under `info.key` (e.g. a stitched archive entry) */
  resolveEntry?: (history: HistoryModel[]) => Pick<HistoryModel, 'watchedSeconds'> | undefined
  /** The link asked to start here (?t=, seconds, e.g. from a podcast's "Watch video"): wins over History */
  startAt?: number | null
  /** The key of a video whose position was set by whoever started it: it is not restored again (#245) */
  placedKeyRef?: MutableRefObject<string | null>
}

/** Where to resume from, or null (nothing saved, under 10 s, or watched to the end) */
export function resumePosition(entry: Pick<HistoryModel, 'watchedSeconds'> | undefined, duration: number | undefined): number | null {
  if (!entry || entry.watchedSeconds <= 10) return null
  const finished = duration && duration > 0 && entry.watchedSeconds >= duration - 15
  return finished ? null : entry.watchedSeconds
}

export function progressPayload(info: WatchProgressInfo, seconds: number) {
  return {
    videoId: info.key,
    title: info.title,
    uploader: info.uploader,
    thumbnailUrl: info.thumbnailUrl,
    duration: info.duration,
    watchedSeconds: Math.floor(seconds),
    service: info.service,
  }
}

export function useWatchProgress(
  videoRef: RefObject<HTMLMediaElement | null>,
  info: WatchProgressInfo | null,
  { pendingPositionRef, elementKey, sourceKey, resolveEntry, startAt, placedKeyRef }: WatchProgressOptions,
) {
  const { data: history, isFetchedAfterMount: historyFresh, isError: historyFailed } = useHistory()
  const addToHistory = useAddToHistory()
  const restoredHistoryForRef = useRef<string | null>(null)
  const lastSavedSecondRef = useRef<number | null>(null)

  /** When the player's second last changed */
  const movedRef = useRef<{ key: string; second: number; at: number } | null>(null)

  const progressInfo = useRef<WatchProgressInfo | null>(null)
  progressInfo.current = info
  const key = info?.key

  // ─── Resume position ─────────────────────────────────────
  useEffect(() => {
    // Wait for History as it is now (not a cached copy from earlier, which may
    // be behind if you watched on another device)
    if (!videoRef.current || !key || !history || !historyFresh) return
    // Only restore once per video. History is refetched every few seconds while
    // watching (we save progress), and re-running this on each refetch used to
    // seek back to the last saved second over and over. Stream switches
    // (quality, audio only) keep their position via pendingPositionRef.
    if (restoredHistoryForRef.current === key) return
    restoredHistoryForRef.current = key
    if (placedKeyRef && placedKeyRef.current === key) { placedKeyRef.current = null; return }
    // Sent from another device with its position: that wins over History
    if (hasPendingPosition(key)) return

    const entry = resolveEntry ? resolveEntry(history) : history.find(h => h.videoId === key)
    const position = startAt ?? resumePosition(entry, progressInfo.current?.duration)
    if (position !== null) {
      const video = videoRef.current
      if (video.readyState >= HTMLMediaElement.HAVE_METADATA) {
        if (!Number.isFinite(video.duration) || video.duration > position) {
          video.currentTime = position
        }
      } else {
        // Not loaded yet: the <video>'s onLoadedMetadata applies it.
        pendingPositionRef.current = position
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceKey, elementKey, history, historyFresh, key])

  /** Whether the video is where it was left (or has moved, when History can't be read), so its position means something */
  const isRestored = () => restoredHistoryForRef.current === key || (historyFailed && (videoRef.current?.currentTime ?? 0) > 0)

  // ─── Add to History when the video first loads ───────────
  const addToHistoryMutate = addToHistory.mutate
  useEffect(() => {
    const current = progressInfo.current
    if (current) addToHistoryMutate({ ...progressPayload(current, 0), watchedSeconds: -1, url: current.url })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  // ─── Saving ──────────────────────────────────────────────
  /** Returns how long ago the player reached this second (ms) */
  const positionAge = useCallback((videoKey: string, seconds: number) => {
    const second = Math.floor(seconds)
    const moved = movedRef.current
    if (moved?.key === videoKey && moved.second === second) return Date.now() - moved.at
    movedRef.current = { key: videoKey, second, at: Date.now() }
    return 0
  }, [])

  // mutate is stable across renders (the mutation object itself isn't)
  const saveProgress = useCallback((seconds: number, viaBeacon = false) => {
    const current = progressInfo.current
    // Nothing worth saving yet, or not restored yet (don't overwrite it with 0)
    if (!current || seconds < 1 || restoredHistoryForRef.current !== current.key) return
    const age = positionAge(current.key, seconds)
    const payload = { ...progressPayload(current, seconds), ...(age > OLD_POSITION_MS ? { ageMs: age } : {}) }
    lastSavedSecondRef.current = payload.watchedSeconds
    // A saved podcast episode watched to the end counts as played (its auto-download is then removed)
    if (current.duration > 0 && isFinished(seconds, current.duration)) markPodcastEpisodeWatched(current.key)
    if (viaBeacon) {
      // The page is going away: a keepalive request still completes
      void fetch('/api/history', {
        method: 'POST',
        keepalive: true,
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'ChruPipe' },
        body: JSON.stringify(payload),
      }).catch(() => {})
    } else {
      addToHistoryMutate(payload)
    }
  }, [addToHistoryMutate, positionAge])

  /** For the <video>'s onTimeUpdate */
  const onTimeUpdate = useCallback(() => {
    const video = videoRef.current
    if (!video) return
    const currentSec = Math.floor(video.currentTime)
    if (progressInfo.current) positionAge(progressInfo.current.key, video.currentTime)
    if (currentSec > 0 && currentSec % 5 === 0 && lastSavedSecondRef.current !== currentSec) {
      saveProgress(currentSec)
    }
  }, [positionAge, saveProgress, videoRef])

  // Pause / end / leaving the page / switching apps / navigating elsewhere
  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    const onPause = () => { if (!video.ended) saveProgress(video.currentTime) }
    const onEnded = () => saveProgress(Number.isFinite(video.duration) ? video.duration : video.currentTime)
    const onHide = () => { if (document.visibilityState === 'hidden') saveProgress(video.currentTime, true) }
    const onPageHide = () => saveProgress(video.currentTime, true)
    video.addEventListener('pause', onPause)
    video.addEventListener('ended', onEnded)
    document.addEventListener('visibilitychange', onHide)
    window.addEventListener('pagehide', onPageHide)
    return () => {
      video.removeEventListener('pause', onPause)
      video.removeEventListener('ended', onEnded)
      document.removeEventListener('visibilitychange', onHide)
      window.removeEventListener('pagehide', onPageHide)
      // Leaving this video (another video or another page in the app)
      if (!video.ended && video.currentTime > 0) saveProgress(video.currentTime, true)
    }
  }, [elementKey, saveProgress, videoRef])

  return { onTimeUpdate, saveProgress, isRestored }
}
