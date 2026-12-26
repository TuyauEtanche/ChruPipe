/**
 * useUpNext: what follows the video on the watch page. The queue, the playlist's order and the place in it, the
 * offer when the video ends, and where playback is (for chapters).
 */
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { useNavigate } from 'react-router-dom'
import { useHistory } from '../../../hooks'
import { useAppStore } from '../../../store/useAppStore'
import { pickUpNext, useQueue, useQueueActions, type UpNext } from '../queue/queue'
import { fetchContext, loadContext, playlistNext, playlistPosition, playlistWatchPath } from '../playlist/playlistContext'
import { isWatched } from '../../../utils/watched'
import { watchPath } from '../../../utils/playback'
import type { StreamModel } from '../../../types'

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
}

export function useUpNext({
  videoRef, videoElementKey, stream, contentKey, listId, listIndex, listResume, hiddenIds,
}: Options) {
  const navigate = useNavigate()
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
  useEffect(() => { setUpNext(null) }, [contentKey])
  // Hidden while it was counting down: don't play it. What was queued or is in a playlist still plays.
  useEffect(() => {
    if (upNext && !upNext.fromQueue && upNext.playlistIndex == null && hiddenIds.has(upNext.video.videoId)) setUpNext(null)
  }, [upNext, hiddenIds])
  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    const onEnded = () => {
      const { queue, history, autoplay, hideShorts, hideMembersOnly, hiddenIds, stream, contentKey, listId, listIndex, listResume } = upNextInputs.current
      if (!stream) return
      setUpNext(pickUpNext(queue, stream.relatedVideos, {
        currentId: contentKey, autoplay, hideShorts, hideMembersOnly, hidden: hiddenIds,
        playlistNext: listId ? playlistNext(loadContext(listId), contentKey, listIndex, listResume) : null,
        isWatched: (id, duration) => isWatched(history?.find(h => h.videoId === id), duration),
      }))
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
  const playUpNext = useCallback(() => {
    if (!upNext) return
    setUpNext(null)
    if (upNext.itemId != null) queueActions.remove.mutate(upNext.itemId)
    navigate(upNext.playlistIndex != null && listId
      ? playlistWatchPath(upNext.video, listId, upNext.playlistIndex)
      // A queued video in the middle of a playlist: remember where the playlist was, so it carries on afterwards
      : listId && upNext.fromQueue
        ? playlistWatchPath(upNext.video, listId, playlistPosition(loadContext(listId), contentKey, listIndex, listResume), true)
        : watchPath({ id: upNext.video.videoId, url: upNext.video.url || undefined }))
  }, [upNext, navigate, queueActions.remove, listId, contentKey, listIndex, listResume])

  const cancelUpNext = () => setUpNext(null)

  return { upNext, playUpNext, cancelUpNext, queue, playlistCtx, playlistPos, playheadSecond }
}
