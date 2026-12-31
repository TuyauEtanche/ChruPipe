/**
 * The watch page's side of playing on other devices. It is two hooks because the video source needs to know whether
 * the video plays elsewhere, and the player bridge needs the element key that the source makes.
 */
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { connectApi } from '../../../api/client'
import { usePlayerBridge } from '../../../connect/usePlayerBridge'
import { selectRemoteActive, useConnectStore } from '../../../connect/useConnectStore'
import type { ConnectVideo } from '../../../connect/types'

/** Which device this video plays on. Call before the source is set up. */
export function useRemoteTarget({ contentKey, refetch }: { contentKey: string; refetch: () => Promise<unknown> }) {
  // Bumped to rebuild the player from freshly fetched links (see reloadStream)
  const [reloadNonce, setReloadNonce] = useState(0)
  const remoteActive = useConnectStore(selectRemoteActive)
  const pendingLoadId = useConnectStore(s => s.pendingLoad?.videoId)
  const [remoteFor, setRemoteFor] = useState<string | null>(null)
  const showRemote = Boolean(remoteActive && remoteFor === contentKey && pendingLoadId !== contentKey)

  // The video moved to another device while this page was open: become its remote. Only a change counts, because a
  // page that was just handed the video can still see the old device marked as playing it. The paused player stays
  // under the card: a new one would start by itself, from the beginning, once the other device goes away.
  const [movedFor, setMovedFor] = useState<string | null>(null)
  const takenBy = useConnectStore(s => (s.playback?.video?.videoId === contentKey ? selectRemoteActive(s)?.id : null) ?? null)
  const previousRef = useRef({ contentKey, takenBy })
  useEffect(() => {
    const previous = previousRef.current
    previousRef.current = { contentKey, takenBy }
    if (takenBy && previous.contentKey === contentKey && previous.takenBy !== takenBy) setMovedFor(contentKey)
  }, [contentKey, takenBy])
  const movedAway = Boolean(takenBy && movedFor === contentKey && pendingLoadId !== contentKey && !showRemote)

  /**
   * Fetches fresh video links and rebuilds the player at [position]. Used
   * when playback handed over from another device can't get going, usually
   * because this page has been open long enough for its links to expire or
   * its connection to go stale.
   */
  const reloadStream = useCallback(async (position: number, play: boolean) => {
    useConnectStore.getState().setPendingLoad({ videoId: contentKey, position, play })
    await refetch()
    setReloadNonce(n => n + 1)
  }, [contentKey, refetch])
  return { remoteActive, showRemote, movedAway, reloadNonce, reloadStream, setRemoteFor }
}

interface Options {
  /** The <video>, or the sound that takes over from it when the phone is locked */
  videoRef: RefObject<HTMLMediaElement>
  videoElementKey: string
  soundLeads: boolean
  /** What's on the page, or null until it's loaded. The same object until something in it changes. */
  video: ConnectVideo | null
  captions: { on: boolean; set: (on: boolean) => void } | null
  /** How long ago this page fetched its video links */
  streamAgeMs: () => number
  contentKey: string
  /** Play all on a YouTube playlist: its id, the place in it, and whether it carries on after a queued video */
  listId: string | null
  listIndex: number
  listResume: boolean
  target: ReturnType<typeof useRemoteTarget>
}

/** Connects the <video> to the other devices, and sends the video to the one that is playing */
export function useRemotePlayback({
  videoRef, videoElementKey, soundLeads, video, captions, streamAgeMs, contentKey, listId, listIndex, listResume, target,
}: Options) {
  const { reloadStream, setRemoteFor, showRemote, reloadNonce } = target
  const { applyPendingLoad } = usePlayerBridge({
    videoRef, videoElementKey, video, captions,
    // A command for the sound must never rebuild the hidden video
    reload: soundLeads ? undefined : reloadStream,
    streamAgeMs: soundLeads ? () => 0 : streamAgeMs,
  })
  const connectEnabled = useConnectStore(s => s.enabled)
  const connectDecidedRef = useRef<string | null>(null)
  // Like Spotify: while another of your devices is playing, opening a video
  // plays it there, and this page becomes its remote
  useEffect(() => {
    if (!video || connectDecidedRef.current === contentKey) return
    connectDecidedRef.current = contentKey
    const connect = useConnectStore.getState()
    const remote = selectRemoteActive(connect)
    if (!remote || connect.pendingLoad?.videoId === contentKey) return
    setRemoteFor(contentKey)
    if (connect.playback?.video?.videoId !== contentKey) {
      connectApi.command({
        type: 'load', video, play: true,
        // Play all handed to the other device: it carries on with the playlist
        ...(listId ? { playlist: { id: listId, index: listIndex, resume: listResume } } : {}),
      }, remote.id).catch(() => setRemoteFor(null))
    }
  }, [video, contentKey, listId, listIndex, listResume])
  // The next video plays on the same <video>, still muted, so the offer stays until that element goes
  useEffect(() => () => useConnectStore.getState().setNeedsTapForSound(false), [showRemote, reloadNonce])

  return { applyPendingLoad, connectEnabled }
}
