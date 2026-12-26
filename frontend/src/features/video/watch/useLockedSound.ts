/**
 * useLockedSound: iPhone stops a video when the phone is locked or the app is left. The sound-only element then
 * takes over at the same position, and the picture comes back there on return (#245).
 */
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { useAppStore } from '../../../store/useAppStore'
import { musicLog } from '../../../player/diagnostics'
import { useMusicStore } from '../../../player/useMusicStore'
import { forgetPause, pauseOnPurpose, wasPausedOnPurpose } from '../../../utils/pauseOnPurpose'
import { lockedSound } from './lockedSound'
import { findSoundPlaylist } from './soundPlaylist'
import { isFloating } from './usePictureInPicture'
import type { StreamModel } from '../../../types'

/** The phone's pause and the page becoming hidden come in either order, at most this far apart */
const TOGETHER_MS = 2000
/** A sound still this close to where it was asked to start has not run */
const SAME_PLACE_S = 0.5
/** A sound further than this from its start has begun to play */
const MOVED_S = 0.1

const PIP_EVENTS = ['enterpictureinpicture', 'leavepictureinpicture', 'webkitpresentationmodechanged']

interface Options {
  videoRef: RefObject<HTMLVideoElement>
  /** Changes with whatever the <video> plays */
  videoElementKey: string
  stream: StreamModel | undefined
  /** Another device plays the video, not this page */
  elsewhere: boolean
  /** Audio only is on */
  audioOnly: boolean
  /** The sound may lead here: Safari's engine, this device plays, and locked playing or Audio only is on */
  allowed: boolean
  contentKey: string
  /** True while the sound leads. Made by the page, because the video's source reads it too. */
  leadingRef: MutableRefObject<boolean>
  /** Told which video the sound already placed, so its saved position isn't applied again */
  placedKeyRef: MutableRefObject<string | null>
  /** Set on a return while paused, so that a source arriving late doesn't start */
  stayPausedRef: MutableRefObject<boolean>
  pendingPositionRef: MutableRefObject<number | null>
  /** Preferred sound languages, the playing one first */
  languages: string[]
  /** The video's downloading, stopped while the sound leads */
  stopLoad: () => void
  startLoad: (position?: number) => void
}

export function useLockedSound(options: Options) {
  const { videoRef, videoElementKey, stream, elsewhere, audioOnly, languages, leadingRef } = options
  const keepPlayingLocked = useAppStore(s => s.keepPlayingLocked)
  const [soundLeads, setSoundLeads] = useState(false)
  /** The video that has played, so its sound is worth looking up */
  const [playedKey, setPlayedKey] = useState<string | null>(null)
  const optionsRef = useRef(options)
  optionsRef.current = options

  /** The content key of the video whose sound the element was started with */
  const ownerRef = useRef<string | null>(null)
  /** The sound element holds this video's sound */
  const readyRef = useRef(false)
  const startedRef = useRef(false)
  const pausedAtRef = useRef<number | null>(null)
  const hiddenAtRef = useRef<number | null>(null)
  const floatingRef = useRef(false)
  const floatedAtRef = useRef<number | null>(null)
  /** Where and when the sound took over, and whether it has been heard since */
  const handOverRef = useRef({ position: 0, at: 0, heard: false })
  /** The <video> this page muted, not the viewer */
  const mutedVideoRef = useRef<HTMLVideoElement | null>(null)

  const eligible = options.allowed && keepPlayingLocked && !audioOnly && !elsewhere
    && stream?.service === 'youtube' && Boolean(stream.hlsUrl) && !stream.isLive

  /** What the rest of the page follows: the sound while it leads, else the video */
  const leaderRef = useMemo<RefObject<HTMLMediaElement>>(() => ({
    get current() { return leadingRef.current ? lockedSound() : videoRef.current },
  }), [videoRef, leadingRef])

  /**
   * iPhone's lock screen shows one element: the last one used during a tap, playing or not, but never a muted one.
   * So the paused <video> is muted while the sound plays, or it would show Play (#279).
   */
  const muteVideo = useCallback(() => {
    const video = videoRef.current
    if (!video || video.muted) return
    video.muted = true
    mutedVideoRef.current = video
  }, [videoRef])
  const unmuteVideo = useCallback(() => {
    if (mutedVideoRef.current) mutedVideoRef.current.muted = false
    mutedVideoRef.current = null
  }, [])
  const mutedByViewer = useCallback(() => {
    const video = videoRef.current
    return Boolean(video?.muted) && mutedVideoRef.current !== video
  }, [videoRef])

  /** The sound leads and still stands where it was asked to start */
  const soundWaits = useCallback(() =>
    Boolean(leadingRef.current) && Math.abs(lockedSound().currentTime - handOverRef.current.position) < MOVED_S,
  [leadingRef])

  /** Starts the sound of [owner]'s video at [position]. No await before play(): iOS may freeze the page at any moment. */
  const startSound = useCallback(({ owner, url, position }: { owner: string; url: string; position: number }) => {
    const video = videoRef.current
    if (!video) return
    const sound = lockedSound()
    const at = Date.now()
    if (sound.getAttribute('src') !== url) sound.src = url
    ownerRef.current = owner
    readyRef.current = true
    handOverRef.current = { position, at, heard: false }
    // After the address: a new one puts the speed back to the default
    sound.defaultPlaybackRate = video.defaultPlaybackRate = video.playbackRate
    sound.playbackRate = video.playbackRate
    sound.volume = video.volume
    sound.muted = false
    forgetPause(sound)
    sound.currentTime = position
    sound.addEventListener('playing', () => {
      handOverRef.current.heard = true
      // Not before: with nothing to show, iPhone would clear the lock screen. Not after a return either.
      if (leadingRef.current) muteVideo()
      musicLog('video lock: sound playing', { ms: Date.now() - at, position: sound.currentTime })
    }, { once: true })
    sound.play().catch((error: unknown) => {
      musicLog('video lock: start refused', { error: (error as DOMException)?.name ?? '?' })
    })
    leadingRef.current = true
  }, [videoRef, leadingRef, muteVideo])

  /** Starts another video's sound before the page shows that video; [open] moves the page there, in the same commit */
  const startNext = useCallback((next: { contentKey: string; soundUrl: string }, position: number, open?: () => void) => {
    const video = videoRef.current
    if (!video) return
    const { placedKeyRef, pendingPositionRef } = optionsRef.current
    pendingPositionRef.current = null
    optionsRef.current.stayPausedRef.current = false
    placedKeyRef.current = next.contentKey
    startSound({ owner: next.contentKey, url: next.soundUrl, position })
    pauseOnPurpose(video)
    optionsRef.current.stopLoad()
    flushSync(() => {
      setSoundLeads(true)
      open?.()
    })
  }, [videoRef, startSound])

  const handlers = useMemo(() => {
    const handOver = (order: 'pause first' | 'hidden first') => {
      const video = videoRef.current
      const now = Date.now()
      if (!video || leadingRef.current || !readyRef.current) return
      if (video.ended || video.muted || wasPausedOnPurpose(video)) return
      if (isFloating(video) || (floatedAtRef.current !== null && now - floatedAtRef.current <= TOGETHER_MS)) return

      const url = lockedSound().getAttribute('src')
      if (!url) return
      const position = video.currentTime
      startSound({ owner: optionsRef.current.contentKey, url, position })
      pauseOnPurpose(video)
      optionsRef.current.stopLoad()
      flushSync(() => setSoundLeads(true))
      musicLog('video lock: hand-over', {
        position, order, msApart: Math.abs((hiddenAtRef.current ?? now) - (pausedAtRef.current ?? now)),
      })
    }

    const comeBack = () => {
      const video = videoRef.current
      if (!leadingRef.current) return
      // The picture failed for good while away: nothing on the page could stop the sound
      if (!video) {
        lockedSound().pause()
        lockedSound().muted = true
        mutedVideoRef.current = null
        leadingRef.current = false
        optionsRef.current.placedKeyRef.current = null
        flushSync(() => setSoundLeads(false))
        return
      }
      const sound = lockedSound()
      const { position: from, at, heard } = handOverRef.current
      const reached = sound.currentTime
      const ended = sound.ended
      const playing = !sound.paused && !ended
      // Judged by where the sound got to, not by whether play() failed: it can play after a refusal.
      // One still loading can read 0 though it says it plays.
      const neverRan = !ended
        && ((!heard && reached < SAME_PLACE_S) || (!playing && Math.abs(reached - from) < SAME_PLACE_S))
      const wanted = playing || (neverRan && !wasPausedOnPurpose(sound))
      const length = Number.isFinite(video.duration) ? video.duration : Infinity
      const position = ended && length !== Infinity ? length : Math.min(neverRan ? from : reached, length)
      musicLog('video lock: back', {
        secondsAway: (Date.now() - at) / 1000, secondsOfSound: neverRan ? 0 : reached - from, playing,
      })

      sound.pause()
      sound.muted = true
      unmuteVideo()
      // Before play(), so that a source that only arrives now may start
      leadingRef.current = false
      optionsRef.current.stayPausedRef.current = !wanted
      optionsRef.current.placedKeyRef.current = null
      video.currentTime = position
      // A video opened while away may not have read its length yet: the page applies the position when it has
      optionsRef.current.pendingPositionRef.current =
        video.readyState < HTMLMediaElement.HAVE_METADATA ? position : null
      // After the position: loading starts from there
      optionsRef.current.startLoad(position)
      flushSync(() => setSoundLeads(false))
      if (wanted) video.play().catch(() => {})
    }

    const onVisibility = () => {
      if (document.visibilityState !== 'hidden') {
        hiddenAtRef.current = null
        comeBack()
        return
      }
      const now = Date.now()
      hiddenAtRef.current = now
      const video = videoRef.current
      if (!video || !video.paused || !startedRef.current) return
      // Paused with no pause event yet since it last played: it was paused this instant
      const pausedAt = pausedAtRef.current
      if (pausedAt === null || now - pausedAt <= TOGETHER_MS) handOver('pause first')
    }

    const onPause = () => {
      const now = Date.now()
      pausedAtRef.current = now
      const hiddenAt = hiddenAtRef.current
      if (hiddenAt !== null && now - hiddenAt <= TOGETHER_MS) handOver('hidden first')
    }

    return { onVisibility, onPause }
  }, [videoRef, leadingRef, startSound, unmuteVideo])

  useEffect(() => {
    document.addEventListener('visibilitychange', handlers.onVisibility)
    return () => document.removeEventListener('visibilitychange', handlers.onVisibility)
  }, [handlers])

  // What the video does
  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    startedRef.current = !video.paused
    pausedAtRef.current = null
    floatingRef.current = false
    floatedAtRef.current = null
    const onPlay = () => {
      startedRef.current = true
      pausedAtRef.current = null
      optionsRef.current.stayPausedRef.current = false
    }
    const onPlaying = () => { onPlay(); setPlayedKey(videoElementKey) }
    const onFloat = () => {
      const floating = isFloating(video)
      if (floatingRef.current && !floating) floatedAtRef.current = Date.now()
      floatingRef.current = floating
    }
    video.addEventListener('play', onPlay)
    video.addEventListener('playing', onPlaying)
    video.addEventListener('pause', handlers.onPause)
    PIP_EVENTS.forEach(name => video.addEventListener(name, onFloat))
    return () => {
      video.removeEventListener('play', onPlay)
      video.removeEventListener('playing', onPlaying)
      video.removeEventListener('pause', handlers.onPause)
      PIP_EVENTS.forEach(name => video.removeEventListener(name, onFloat))
    }
  }, [videoRef, videoElementKey, handlers])

  const stopSound = useCallback(() => {
    const wasReady = readyRef.current
    readyRef.current = false
    optionsRef.current.placedKeyRef.current = null
    unmuteVideo()
    if (leadingRef.current) {
      leadingRef.current = false
      optionsRef.current.startLoad()
      setSoundLeads(false)
    }
    if (!wasReady) return
    const sound = lockedSound()
    const url = sound.getAttribute('src')
    sound.pause()
    sound.muted = true
    // Emptied a moment later, so that what follows the sound can still read its position
    queueMicrotask(() => {
      if (readyRef.current || sound.getAttribute('src') !== url) return
      sound.removeAttribute('src')
      sound.load()
    })
  }, [leadingRef, unmuteVideo])

  // Another video or source, Audio only or the setting changed, or moved to another device
  useEffect(() => () => {
    // The page moved on to the video the sound is already playing: it goes on leading. What is read here was
    // written by the newest render.
    const { contentKey: shown, allowed } = optionsRef.current
    if (leadingRef.current && ownerRef.current === shown && allowed) return
    stopSound()
  }, [videoElementKey, eligible, leadingRef, stopSound])

  // The page closed
  useEffect(() => stopSound, [stopSound])
  // Its <video> can stay the one the lock screen shows until it is cleaned up. By now its position is saved.
  const lastVideoRef = useRef<HTMLVideoElement | null>(null)
  useEffect(() => { if (videoRef.current) lastVideoRef.current = videoRef.current })
  useEffect(() => () => {
    const video = lastVideoRef.current
    if (video && !video.isConnected) video.muted = true
  }, [])

  // Looked up while the video plays, so that nothing has to be at the lock
  const played = playedKey === videoElementKey
  const languageList = languages.join(',')
  useEffect(() => {
    if (!eligible || !played || soundLeads || !stream?.hlsUrl) return
    let current = true
    void findSoundPlaylist(stream.hlsUrl, languageList.split(',')).then(found => {
      if (!current || leadingRef.current || useMusicStore.getState().playing) return
      // No sound of its own: nothing takes over (the plain file is not reliable enough, #242)
      if (!found) { readyRef.current = false; return }
      const url = `/api/hls?url=${encodeURIComponent(found)}`
      const sound = lockedSound()
      if (sound.getAttribute('src') !== url) sound.src = url
      readyRef.current = true
    })
    return () => { current = false }
  }, [eligible, played, soundLeads, stream, videoElementKey, languageList])

  // A song starts while the page stays open: an element still holding a file takes the song's lock screen
  // buttons (#279). It is looked up again when the video plays.
  useEffect(() => useMusicStore.subscribe((now, before) => {
    if (!now.playing || before.playing || leadingRef.current) return
    // Also with a lookup still running, which the song makes come to nothing
    setPlayedKey(null)
    if (!readyRef.current) return
    readyRef.current = false
    const sound = lockedSound()
    sound.removeAttribute('src')
    sound.load()
  }), [leadingRef])

  return { leaderRef, soundLeads, startNext, mutedByViewer, soundWaits }
}
