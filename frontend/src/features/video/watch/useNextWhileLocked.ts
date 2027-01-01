/**
 * useNextWhileLocked: with the phone locked, the next video starts as sound the moment the current one ends (#245).
 *
 * iPhone may freeze a hidden page that plays nothing, and only lets a sound start at once. So the next video and its
 * sound are looked up beforehand, and at the end there is nothing to wait for.
 */
import { useCallback, useEffect, useRef, type MutableRefObject, type RefObject } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { apiStatus, videoUnavailableReason } from '../../../api/client'
import { fetchStream, useHistory } from '../../../hooks'
import { resumePosition } from '../../../hooks/useWatchProgress'
import { musicLog } from '../../../player/diagnostics'
import { useMusicStore } from '../../../player/useMusicStore'
import { contentUrlOf } from '../../../utils/playback'
import { wasPausedOnPurpose } from '../../../utils/pauseOnPurpose'
import type { UpNext } from '../queue/queue'
import { findSoundPlaylist } from './soundPlaylist'
import { isFloating } from '../../../player/video/usePictureInPicture'
import type { StreamModel } from '../../../types'

/** How long before the end it is looked up on a page that is shown */
const AHEAD_S = 90
const RETRY_MS = 15_000
/** Older than this, its links may no longer work */
const OLD_MS = 2 * 60 * 60_000

/** The next video, ready to start */
export interface NextRecord {
  /** Which pick this is, so that a change of queue or settings is noticed */
  pickKey: string
  /** The address of the page it was picked on */
  from: string
  next: UpNext
  /** How many unavailable suggestions were passed over */
  skipped: number
  contentKey: string
  contentUrl: string
  stream: StreamModel
  soundUrl: string
  position: number
  foundAt: number
}

/** A lookup that is running, or that ended with nothing: not to be started again for the same pick */
interface Lookup { pickKey: string; from: string; running: boolean; turn: number }

interface Options {
  videoRef: RefObject<HTMLVideoElement>
  /** The <video>, or the sound while it leads */
  leaderRef: RefObject<HTMLMediaElement>
  leaderKey: string
  videoElementKey: string
  leadingRef: RefObject<boolean>
  /** Muted by the viewer, not by the page while the sound leads */
  mutedByViewer: () => boolean
  /** The sound leads but hasn't begun to play */
  soundWaits: () => boolean
  recordRef: MutableRefObject<NextRecord | null>
  /** The sound may lead here */
  allowed: boolean
  audioOnly: boolean
  languages: string[]
  stream: StreamModel | undefined
  /** The address of the video on the page */
  contentUrl: string
  /** "Up next" as offered when the video ended, not cancelled */
  upNext: UpNext | null
  pickNext: () => UpNext | null
  openNext: (next: UpNext, skipped?: number) => void
  startNext: (next: NextRecord, position: number, open?: () => void) => void
  saveProgress: (seconds: number) => void
  pendingPositionRef: RefObject<number | null>
}

const keyOf = (next: UpNext) => `${next.itemId ?? ''}|${next.playlistIndex ?? ''}|${next.video.videoId}`
const isHidden = () => document.visibilityState === 'hidden'

export function useNextWhileLocked(options: Options) {
  const { videoRef, leaderRef, leaderKey, videoElementKey, allowed, contentUrl, recordRef } = options
  const queryClient = useQueryClient()
  const { data: history } = useHistory()
  const latest = useRef({ ...options, history })
  latest.current = { ...options, history }

  const lookupRef = useRef<Lookup | null>(null)
  const turnRef = useRef(0)
  const retryRef = useRef<number>()
  /** The video ended with the page hidden before the next one was ready */
  const waitingRef = useRef(false)

  const drop = useCallback(() => {
    turnRef.current++
    window.clearTimeout(retryRef.current)
    lookupRef.current = null
    recordRef.current = null
    waitingRef.current = false
  }, [recordRef])

  const secondsLeft = () => {
    const { leaderRef, stream } = latest.current
    const leader = leaderRef.current
    if (!leader || !stream) return Infinity
    const length = Number.isFinite(leader.duration) && leader.duration > 0 ? leader.duration : stream.duration
    return length > 0 ? length - leader.currentTime : Infinity
  }

  /** Starts the next video now, or notes that it is wanted as soon as it is ready */
  const go = useCallback((when: 'ended' | 'countdown' | 'late') => {
    const { allowed, videoRef, leaderRef, recordRef, pickNext, openNext, startNext, saveProgress, contentUrl, history, stream, mutedByViewer } = latest.current
    const video = videoRef.current
    const leader = leaderRef.current
    if (!allowed || !isHidden() || !video || !leader || !stream || mutedByViewer() || isFloating(video)) return
    // A song was started meanwhile: it is not to be talked over
    if (useMusicStore.getState().playing) return
    const next = pickNext()
    const record = recordRef.current
    if (!next || !record || record.pickKey !== keyOf(next) || record.from !== contentUrl) {
      if (next) consider(true)
      waitingRef.current = Boolean(next && lookupRef.current?.running)
      if (!waitingRef.current) musicLog('video next: nothing to start', { reason: next ? 'not ready' : 'nothing follows' })
      return
    }
    waitingRef.current = false
    // Now: once the sound has its new address, this video's end can't be read any more
    saveProgress(Number.isFinite(leader.duration) ? leader.duration : stream.duration)
    const position = resumePosition(history?.find(h => h.videoId === record.contentKey), record.stream.duration) ?? 0
    musicLog('video next: start', { when, position })
    startNext(record, position, () => {
      queryClient.setQueryData(['stream', record.contentUrl], record.stream)
      openNext(record.next, record.skipped)
    })
  }, [queryClient])

  const lookUp = useCallback(async (next: UpNext, lookup: Lookup, retried: boolean) => {
    const started = Date.now()
    const stale = () => lookup.turn !== turnRef.current
    const fail = (reason: string, retry: boolean) => {
      musicLog('video next: not ready', { reason })
      if (retry && !retried) {
        retryRef.current = window.setTimeout(() => void lookUp(next, lookup, true), RETRY_MS)
        return
      }
      lookup.running = false
      if (waitingRef.current) musicLog('video next: nothing to start', { reason })
      waitingRef.current = false
    }
    const candidates = [next.video, ...(next.fallbacks ?? [])]
    let skipped = 0
    let found: StreamModel | null = null
    let url = ''
    while (!found) {
      url = contentUrlOf(candidates[skipped].videoId, candidates[skipped].url)
      try {
        found = await fetchStream(url)
      } catch (error) {
        if (stale()) return
        // Only autoplay may pass over a video: what was queued or is in a playlist is the one wanted
        if (videoUnavailableReason(error) !== null) {
          if (skipped + 1 >= candidates.length) return fail('unavailable', false)
          skipped++
          continue
        }
        const status = apiStatus(error)
        return fail(`stream ${status ?? 'failed'}`, status !== 403 && status !== 429)
      }
      if (stale()) return
    }
    if (found.service !== 'youtube' || !found.hlsUrl || found.isLive) return fail('not a recorded YouTube video', false)
    let refused = 0
    const sound = await findSoundPlaylist(found.hlsUrl, latest.current.languages, status => { refused = status })
    if (stale()) return
    if (!sound) return fail(refused ? `sound ${refused}` : 'no sound', refused !== 403 && refused !== 429)
    const { recordRef, history } = latest.current
    recordRef.current = {
      pickKey: lookup.pickKey, from: lookup.from, next, skipped, contentKey: found.id, contentUrl: url, stream: found,
      soundUrl: `/api/hls?url=${encodeURIComponent(sound)}`,
      position: resumePosition(history?.find(h => h.videoId === found!.id), found.duration) ?? 0,
      foundAt: Date.now(),
    }
    lookup.running = false
    musicLog('video next: ready', { ms: Date.now() - started, secondsLeft: Math.round(secondsLeft()), skipped })
    const leader = latest.current.leaderRef.current
    if (waitingRef.current && leader?.ended) go('late')
  }, [go])

  /** Looks the next video up, if it is time to and it isn't already known. [now]: whatever is left to play. */
  const consider = useCallback((now = false) => {
    const { allowed, stream, videoRef, leaderRef, leadingRef, recordRef, pickNext, contentUrl, audioOnly, soundWaits } = latest.current
    const video = videoRef.current
    const leader = leaderRef.current
    if (!allowed || !stream || !video || !leader) return
    const record = recordRef.current
    // The page's own video hasn't played yet: its record is still what a lock would start
    if (record?.contentUrl === contentUrl && !leadingRef.current) return
    // The sound that is starting comes first: timeupdate asks again once it moves
    if (!now && soundWaits()) return
    const soon = secondsLeft() <= AHEAD_S
    // The bar can be dragged to the end from the lock screen, so a hidden page doesn't wait for the last part.
    // iPhone has already paused the video when the page is hidden, so Audio only goes by who paused it.
    const playingUnseen = isHidden()
      && (leadingRef.current || !leader.paused || (audioOnly && !wasPausedOnPurpose(video)))
    if (!now && !soon && !playingUnseen) return
    const next = pickNext()
    if (!next) { drop(); return }
    const pickKey = keyOf(next)
    const lookup = lookupRef.current
    if (lookup && lookup.pickKey === pickKey && lookup.from === contentUrl) {
      const old = record?.pickKey === pickKey && Date.now() - record.foundAt > OLD_MS && soon
      if (lookup.running || !old) return
    } else {
      const waiting = waitingRef.current
      drop()
      waitingRef.current = waiting
    }
    const fresh = { pickKey, from: contentUrl, running: true, turn: ++turnRef.current }
    lookupRef.current = fresh
    void lookUp(next, fresh, false)
  }, [drop, lookUp])

  // Another video was opened, or the sound may no longer lead here
  useEffect(() => {
    const record = recordRef.current
    const lookup = lookupRef.current
    const opened = record?.contentUrl === contentUrl
    if (!allowed || (!opened && ((record && record.from !== contentUrl) || (lookup && lookup.from !== contentUrl)))) drop()
  }, [allowed, contentUrl, drop, recordRef])
  useEffect(() => drop, [drop])

  // Every change of the queue or the settings comes with a render
  useEffect(() => { consider() })

  useEffect(() => {
    const leader = leaderRef.current
    if (!leader) return
    const onTime = () => consider()
    const onEnded = () => go('ended')
    leader.addEventListener('timeupdate', onTime)
    leader.addEventListener('seeked', onTime)
    leader.addEventListener('ended', onEnded)
    return () => {
      leader.removeEventListener('timeupdate', onTime)
      leader.removeEventListener('seeked', onTime)
      leader.removeEventListener('ended', onEnded)
    }
  }, [leaderRef, leaderKey, consider, go])

  // Its video played on the page: nothing more to do for it
  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    const onPlaying = () => { if (recordRef.current?.contentUrl === latest.current.contentUrl) recordRef.current = null }
    video.addEventListener('playing', onPlaying)
    return () => video.removeEventListener('playing', onPlaying)
  }, [videoRef, videoElementKey, recordRef])

  useEffect(() => {
    const onVisibility = () => {
      if (!isHidden()) { waitingRef.current = false; return }
      const { allowed, videoRef, leaderRef, leadingRef, recordRef, contentUrl, upNext, startNext, pendingPositionRef, mutedByViewer } = latest.current
      const video = videoRef.current
      if (!allowed || !video) return
      // Locked while "Up next" counts down
      if (upNext && leaderRef.current?.ended) { go('countdown'); return }
      // Locked after the next video opened and before it played
      const record = recordRef.current
      if (record?.contentUrl === contentUrl && !leadingRef.current) {
        if (wasPausedOnPurpose(video) || mutedByViewer() || useMusicStore.getState().playing) return
        const position = pendingPositionRef.current ?? record.position
        musicLog('video next: start', { when: 'loading', position })
        startNext(record, position, () => {
          // The page doesn't then depend on its own request succeeding while locked. Cancelled first, or that
          // request's failure would still be shown.
          void queryClient.cancelQueries({ queryKey: ['stream', record.contentUrl] })
          queryClient.setQueryData(['stream', record.contentUrl], record.stream)
        })
        return
      }
      consider()
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [consider, go, queryClient])
}
