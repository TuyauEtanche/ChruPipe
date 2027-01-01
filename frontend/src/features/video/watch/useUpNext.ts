/**
 * useUpNext: what follows the video on the watch page. The queue, the playlist's order and the place in it, the
 * offer when the video ends, and where playback is (for chapters).
 */
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useHistory } from '../../../hooks'
import { useAppStore } from '../../../store/useAppStore'
import { pickUpNext, useQueue, useQueueActions, type UpNext } from '../queue/queue'
import type { ConnectVideo } from '../../../connect/types'
import { fetchContext, loadContext, playlistNext, playlistPosition, playlistWatchPath } from '../playlist/playlistContext'
import { isWatched } from '../../../utils/watched'
import { watchPath } from '../../../utils/playback'
import type { StreamModel } from '../../../types'

/** Carried with the address of a video that autoplay opened, never of one the person opened */
interface Suggested {
  /** What to go on to if this one is unavailable */
  fallbacks: ConnectVideo[]
  /** An unavailable one was passed over to get here */
  skipped?: boolean
}

const suggestionPath = (video: ConnectVideo) => watchPath({ id: video.videoId, url: video.url || undefined })

interface Options {
  /** The <video>, or the sound that takes over from it when the phone is locked */
  videoRef: RefObject<HTMLMediaElement>
  /** Changes when the element is replaced */
  videoElementKey: string
  stream: StreamModel | undefined
  contentKey: string
  /** Play all on a YouTube playlist: its id, the place in it, and whether it carries on after a queued video */
  listId: string | null
  listIndex: number
  listResume: boolean
  /** Videos hidden from suggestions: never autoplayed */
  hiddenIds: ReadonlySet<string>
  /** YouTube won't give this video out (not a timeout or a refused request) */
  unavailable: boolean
  /** In a watch party nothing follows by itself */
  off?: boolean
}

export function useUpNext({
  videoRef, videoElementKey, stream, contentKey, listId, listIndex, listResume, hiddenIds, unavailable, off = false,
}: Options) {
  const offRef = useRef(off)
  offRef.current = off
  const navigate = useNavigate()
  const suggested = (useLocation().state as { suggested?: Suggested } | null)?.suggested
  const { data: queue = [] } = useQueue()
  const queueActions = useQueueActions()
  const { data: history } = useHistory()
  const { autoplay, hideShorts, hideMembersOnly } = useAppStore()
  const [upNext, setUpNext] = useState<UpNext | null>(null)
  const [playheadSecond, setPlayheadSecond] = useState(0)
  // This browser's copy of the playlist order; on a device the playlist was handed to (started on the phone), the
  // server's copy is fetched once and cached here, so Up next and the panel work the same
  const [playlistCtx, setPlaylistCtx] = useState(() => (listId ? loadContext(listId) : null))
  useEffect(() => {
    if (!listId) { setPlaylistCtx(null); return }
    let current = true
    void fetchContext(listId).then(ctx => { if (current) setPlaylistCtx(ctx) })
    return () => { current = false }
  }, [listId])
  const playlistPos = playlistPosition(playlistCtx, contentKey, listIndex, listResume)
  const upNextInputs = useRef({ queue, history, autoplay, hideShorts, hideMembersOnly, hiddenIds, stream, contentKey, listId, listIndex, listResume })
  upNextInputs.current = { queue, history, autoplay, hideShorts, hideMembersOnly, hiddenIds, stream, contentKey, listId, listIndex, listResume }
  /** What would follow the video on the page right now */
  const pickNext = useCallback((): UpNext | null => {
    const { queue, history, autoplay, hideShorts, hideMembersOnly, hiddenIds, stream, contentKey, listId, listIndex, listResume } = upNextInputs.current
    if (!stream) return null
    return pickUpNext(queue, stream.relatedVideos, {
      currentId: contentKey, autoplay, hideShorts, hideMembersOnly, hidden: hiddenIds,
      playlistNext: listId ? playlistNext(loadContext(listId), contentKey, listIndex, listResume) : null,
      isWatched: (id, duration) => isWatched(history?.find(h => h.videoId === id), duration),
    })
  }, [])
  const removeQueuedRef = useRef(queueActions.remove.mutate)
  removeQueuedRef.current = queueActions.remove.mutate
  /** Takes [next] off the queue and opens it. [skipped] suggestions were already found unavailable. */
  const openNext = useCallback((next: UpNext, skipped = 0) => {
    const { contentKey, listId, listIndex, listResume } = upNextInputs.current
    if (next.itemId != null) removeQueuedRef.current(next.itemId)
    if (next.fallbacks) {
      const [video, ...fallbacks] = [next.video, ...next.fallbacks].slice(skipped)
      navigate(suggestionPath(video), { state: { suggested: { fallbacks, ...(skipped ? { skipped: true } : {}) } } })
      return
    }
    navigate(next.playlistIndex != null && listId
      ? playlistWatchPath(next.video, listId, next.playlistIndex)
      // A queued video in the middle of a playlist: remember where the playlist was, so it carries on afterwards
      : listId && next.fromQueue
        ? playlistWatchPath(next.video, listId, playlistPosition(loadContext(listId), contentKey, listIndex, listResume), true)
        : suggestionPath(next.video))
  }, [navigate])
  useEffect(() => { setUpNext(null) }, [contentKey, off])
  // Hidden while it was counting down: don't play it. What was queued or is in a playlist still plays.
  useEffect(() => {
    if (upNext && !upNext.fromQueue && upNext.playlistIndex == null && hiddenIds.has(upNext.video.videoId)) setUpNext(null)
  }, [upNext, hiddenIds])
  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    const onEnded = () => {
      if (upNextInputs.current.stream && !offRef.current) setUpNext(pickNext())
    }
    const onTime = () => setPlayheadSecond(Math.floor(video.currentTime))
    // Playing again dismisses "Up next"; seeking back alone does not
    const onPlay = () => setUpNext(null)
    video.addEventListener('ended', onEnded)
    video.addEventListener('timeupdate', onTime)
    video.addEventListener('play', onPlay)
    return () => {
      video.removeEventListener('ended', onEnded)
      video.removeEventListener('timeupdate', onTime)
      video.removeEventListener('play', onPlay)
    }
  }, [videoElementKey])
  // Autoplay opened a video that can't be played: go on to the next suggestion instead of stopping (#267)
  const fallbacks = suggested?.fallbacks.filter(v => !hiddenIds.has(v.videoId)) ?? []
  const skipping = unavailable && fallbacks.length > 0
  useEffect(() => {
    if (!skipping) return
    const [next, ...rest] = fallbacks
    navigate(suggestionPath(next), { replace: true, state: { suggested: { fallbacks: rest, skipped: true } } })
  }, [skipping, contentKey])
  const playUpNext = useCallback(() => {
    if (!upNext) return
    setUpNext(null)
    openNext(upNext)
  }, [upNext, openNext])

  const cancelUpNext = () => setUpNext(null)

  return { upNext, playUpNext, cancelUpNext, pickNext, openNext, skipping, skipped: !!suggested?.skipped, queue, playlistCtx, playlistPos, playheadSecond }
}
