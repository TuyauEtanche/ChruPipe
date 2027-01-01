/**
 * The watch page's side of playing on other devices. It is two hooks because the video source needs to know whether
 * the video plays elsewhere, and the player bridge needs the element key that the source makes.
 */
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { connectApi } from '../../../api/client'
import { usePlayerBridge } from '../../../connect/usePlayerBridge'
import { opensThere, selectRemoteActive, useConnectStore } from '../../../connect/useConnectStore'
import { livePosition } from '../../../connect/position'
import type { ConnectVideo, PlaybackState } from '../../../connect/types'

/** Which device this video plays on. Call before the source is set up. */
export function useRemoteTarget({ contentKey, refetch, playerPaused }: {
  contentKey: string
  refetch: () => Promise<unknown>
  /** Whether this page's player is paused, read when another device takes the video */
  playerPaused: () => boolean
}) {
  const pausedNow = useRef(playerPaused)
  pausedNow.current = playerPaused
  // Bumped to rebuild the player from freshly fetched links (see reloadStream)
  const [reloadNonce, setReloadNonce] = useState(0)
  const remoteActive = useConnectStore(selectRemoteActive)
  const pendingLoadId = useConnectStore(s => s.pendingLoad?.videoId)
  const [remoteFor, setRemoteFor] = useState<string | null>(null)
  const showRemote = Boolean(remoteActive && remoteFor === contentKey && pendingLoadId !== contentKey)
  // This page was the remote, the other device no longer has the video, and it wasn't moved here: the player that
  // comes back stays paused, or sound would start on a device nobody touched
  const movedHere = useConnectStore(s => s.activeDeviceId === s.deviceId)
  const heldPaused = remoteFor === contentKey && !remoteActive && pendingLoadId !== contentKey && !movedHere
  // It plays here now: another device starting something later doesn't make this page a remote again
  useEffect(() => { if (movedHere) setRemoteFor(null) }, [movedHere])
  // What was decided for another video says nothing about this one, also when coming back to it
  useEffect(() => setRemoteFor(decided => decided === contentKey ? decided : null), [contentKey])

  // The video moved to another device while this page was open: become its remote. Only a change counts, because a
  // page that was just handed the video can still see the old device marked as playing it. The paused player stays
  // under the card: a new one would start by itself, from the beginning, once the other device goes away.
  const [movedFor, setMovedFor] = useState<string | null>(null)
  const takenBy = useConnectStore(s => (s.playback?.video?.videoId === contentKey ? selectRemoteActive(s)?.id : null) ?? null)
  const previousRef = useRef({ contentKey, takenBy })
  useEffect(() => {
    const previous = previousRef.current
    previousRef.current = { contentKey, takenBy }
    // Both devices may play the same video now: it only moved if this player was paused for it
    if (takenBy && previous.contentKey === contentKey && previous.takenBy !== takenBy && pausedNow.current()) setMovedFor(contentKey)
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
  return { remoteActive, showRemote, movedAway, heldPaused, reloadNonce, reloadStream, setRemoteFor }
}

/** A pick older than this was for something else */
const PICK_MS = 10_000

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
  /** Where the video is, or is about to go once it has loaded; null until its saved position is known */
  place: () => number | null
  /** Puts the video where another device left it */
  putAt: (position: number) => void
  /** The watch party this video is watched in: it plays here, whatever other devices do */
  partyId: string | null
}

/** Connects the <video> to the other devices, and sends the video to the one that is playing */
export function useRemotePlayback({
  videoRef, videoElementKey, soundLeads, video, captions, streamAgeMs, contentKey, listId, listIndex, listResume, target, place, putAt, partyId,
}: Options) {
  // In a party only the first start after joining takes over, or every resume would pause the other devices again
  const tookOver = useRef<string | null>(null)
  const takesOver = () => {
    if (!partyId) return true
    if (tookOver.current === partyId) return false
    tookOver.current = partyId
    return true
  }
  const { reloadStream, setRemoteFor, showRemote, movedAway, reloadNonce, remoteActive } = target
  const { applyPendingLoad } = usePlayerBridge({
    videoRef, videoElementKey, video, captions,
    // A command for the sound must never rebuild the hidden video
    reload: soundLeads ? undefined : reloadStream,
    streamAgeMs: soundLeads ? () => 0 : streamAgeMs,
    place, takesOver,
  })
  const latest = useRef({ place, putAt })
  latest.current = { place, putAt }
  const connectEnabled = useConnectStore(s => s.enabled)
  const connectDecidedRef = useRef<string | null>(null)
  // A video opened here plays here. It goes to another device only if that one was picked and waits, and this
  // page is that one's remote if it plays this very video (see opensThere)
  const videosGoTo = useConnectStore(s => s.videosGoTo)
  const remoteId = remoteActive?.id
  const pick = useConnectStore(s => s.picked)
  useEffect(() => {
    if (!video) return
    // Watched in a party: decided, so that the video doesn't move elsewhere when the party ends
    if (partyId) { connectDecidedRef.current = contentKey; return }
    const connect = useConnectStore.getState()
    // Only a pick made on this page: a device can also become the active one by reconnecting, or by a pick elsewhere
    const picked = Boolean(pick && pick.deviceId === remoteId && Date.now() - pick.at < PICK_MS)
    if (picked) connect.setPicked(null)
    if (connectDecidedRef.current === contentKey) {
      // A device picked before this video started here: there was nothing to move yet, so send it now
      if (!picked || connect.videosGoTo !== remoteId || !videoRef.current?.paused) return
    }
    connectDecidedRef.current = contentKey
    const remote = opensThere(connect, contentKey)
    if (!remote || connect.pendingLoad?.videoId === contentKey) return
    setRemoteFor(contentKey)
    if (!(connect.playback?.playing && connect.playback.video?.videoId === contentKey)) {
      connectApi.command({
        type: 'load', video, play: true,
        // Not known yet: the server looks it up
        position: latest.current.place() ?? undefined,
        // Play all handed to the other device: it carries on with the playlist
        ...(listId ? { playlist: { id: listId, index: listIndex, resume: listResume } } : {}),
      }, remote.id).catch(() => setRemoteFor(null))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [video, contentKey, listId, listIndex, listResume, remoteId, pick, videosGoTo, partyId])

  // The device that played this video went away: carry on from where it was, not from where this page was
  const elsewhere = showRemote || movedAway
  const playback = useConnectStore(s => s.playback)
  const thereRef = useRef<{ contentKey: string; state: PlaybackState } | null>(null)
  useEffect(() => {
    if (playback?.video?.videoId === contentKey && (elsewhere || thereRef.current)) thereRef.current = { contentKey, state: playback }
    const there = thereRef.current
    if (elsewhere || !there) return
    thereRef.current = null
    const connect = useConnectStore.getState()
    // Moved back here: that brings its own position
    if (there.contentKey !== contentKey || connect.activeDeviceId === connect.deviceId || connect.pendingLoad?.videoId === contentKey) return
    const position = livePosition(there.state, Date.now(), connect.serverOffset)
    const duration = there.state.video?.duration ?? 0
    if (position >= 1 && !(duration > 0 && position >= duration - 15)) latest.current.putAt(position)
  }, [elsewhere, playback, contentKey])
  // The next video plays on the same <video>, still muted, so the offer stays until that element goes
  useEffect(() => () => useConnectStore.getState().setNeedsTapForSound(false), [showRemote, reloadNonce])

  return { applyPendingLoad, connectEnabled }
}
