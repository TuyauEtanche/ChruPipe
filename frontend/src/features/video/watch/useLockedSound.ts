/**
 * useLockedSound: iPhone stops a video when the phone is locked or the app is left. The sound-only element then
 * takes over at the same position, and the picture comes back there on return (#245).
 */
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { useAppStore } from '../../../store/useAppStore'
import { wantsAudioPlaylist } from '../../../player/audioPlaylist'
import { musicLog } from '../../../player/diagnostics'
import { forgetPause, pauseOnPurpose, wasPausedOnPurpose } from '../../../player/pauseOnPurpose'
import { lockedSound } from './lockedSound'
import { findSoundPlaylist } from './soundPlaylist'
import { isFloating } from './usePictureInPicture'
import type { StreamModel } from '../../../types'

/** The phone's pause and the page becoming hidden come in either order, at most this far apart */
const TOGETHER_MS = 2000
/** A sound still this close to where it was asked to start has not run */
const SAME_PLACE_S = 0.5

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
  /** Preferred sound languages, the playing one first */
  languages: string[]
  /** The video's downloading, stopped while the sound leads */
  stopLoad: () => void
  startLoad: () => void
}

export function useLockedSound(options: Options) {
  const { videoRef, videoElementKey, stream, elsewhere, audioOnly, languages } = options
  const keepPlayingLocked = useAppStore(s => s.keepPlayingLocked)
  const [soundLeads, setSoundLeads] = useState(false)
  /** The video that has played, so its sound is worth looking up */
  const [playedKey, setPlayedKey] = useState<string | null>(null)
  const optionsRef = useRef(options)
  optionsRef.current = options

  const leadingRef = useRef(false)
  /** The sound element holds this video's sound */
  const readyRef = useRef(false)
  const startedRef = useRef(false)
  const pausedAtRef = useRef<number | null>(null)
  const hiddenAtRef = useRef<number | null>(null)
  const floatingRef = useRef(false)
  const floatedAtRef = useRef<number | null>(null)
  /** Where and when the sound took over, and whether it has been heard since */
  const handOverRef = useRef({ position: 0, at: 0, heard: false })

  /** Safari's engine, which stops videos at a lock and plays the sound's playlist itself */
  const [safari] = useState(() => wantsAudioPlaylist(document.createElement('video')))
  const eligible = keepPlayingLocked && !audioOnly && !elsewhere
    && stream?.service === 'youtube' && Boolean(stream.hlsUrl) && !stream.isLive && safari

  /** What the rest of the page follows: the sound while it leads, else the video */
  const leaderRef = useMemo<RefObject<HTMLMediaElement>>(() => ({
    get current() { return leadingRef.current ? lockedSound() : videoRef.current },
  }), [videoRef])

  const handlers = useMemo(() => {
    const handOver = (order: 'pause first' | 'hidden first') => {
      const video = videoRef.current
      const now = Date.now()
      if (!video || leadingRef.current || !readyRef.current) return
      if (video.ended || video.muted || wasPausedOnPurpose(video)) return
      if (isFloating(video) || (floatedAtRef.current !== null && now - floatedAtRef.current <= TOGETHER_MS)) return

      const sound = lockedSound()
      const position = video.currentTime
      handOverRef.current = { position, at: now, heard: false }
      sound.defaultPlaybackRate = video.defaultPlaybackRate = video.playbackRate
      sound.playbackRate = video.playbackRate
      sound.volume = video.volume
      sound.muted = false
      forgetPause(sound)
      sound.currentTime = position
      sound.addEventListener('playing', () => {
        handOverRef.current.heard = true
        musicLog('video lock: sound playing', { ms: Date.now() - now, position: sound.currentTime })
      }, { once: true })
      // No await before this: iOS may freeze the page at any moment
      sound.play().catch((error: unknown) => {
        musicLog('video lock: start refused', { error: (error as DOMException)?.name ?? '?' })
      })
      pauseOnPurpose(video)
      optionsRef.current.stopLoad()
      leadingRef.current = true
      flushSync(() => setSoundLeads(true))
      musicLog('video lock: hand-over', {
        position, order, msApart: Math.abs((hiddenAtRef.current ?? now) - (pausedAtRef.current ?? now)),
      })
    }

    const comeBack = () => {
      const video = videoRef.current
      if (!leadingRef.current || !video) return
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
      leadingRef.current = false
      video.currentTime = position
      // After the position: loading starts from there
      optionsRef.current.startLoad()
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
  }, [videoRef])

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
    const onPlay = () => { startedRef.current = true; pausedAtRef.current = null }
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

  // Another video or source, Audio only or the setting changed, moved to another device, or the page closed
  useEffect(() => () => {
    const wasReady = readyRef.current
    readyRef.current = false
    if (leadingRef.current) {
      leadingRef.current = false
      optionsRef.current.startLoad()
      setSoundLeads(false)
    }
    if (!wasReady) return
    const sound = lockedSound()
    const url = sound.getAttribute('src')
    sound.pause()
    // Emptied a moment later, so that what follows the sound can still read its position
    queueMicrotask(() => {
      if (readyRef.current || sound.getAttribute('src') !== url) return
      sound.removeAttribute('src')
      sound.load()
    })
  }, [videoElementKey, eligible])

  // Looked up while the video plays, so that nothing has to be at the lock
  const played = playedKey === videoElementKey
  const languageList = languages.join(',')
  useEffect(() => {
    if (!eligible || !played || soundLeads || !stream?.hlsUrl) return
    let current = true
    void findSoundPlaylist(stream.hlsUrl, languageList.split(',')).then(found => {
      if (!current || leadingRef.current) return
      // No sound of its own: nothing takes over (the plain file is not reliable enough, #242)
      if (!found) { readyRef.current = false; return }
      const url = `/api/hls?url=${encodeURIComponent(found)}`
      const sound = lockedSound()
      if (sound.getAttribute('src') !== url) sound.src = url
      readyRef.current = true
    })
    return () => { current = false }
  }, [eligible, played, soundLeads, stream, videoElementKey, languageList])

  return { leaderRef, soundLeads }
}
