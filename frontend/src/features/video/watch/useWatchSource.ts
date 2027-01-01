/**
 * useWatchSource: what the watch page's <video> plays. The chosen stream and quality, the HLS player with its
 * recovery and fallbacks, the direct-link retry, Audio only, and the saved volume and speed.
 */
import { startPlaying } from '../../../utils/leader'
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject, type RefObject } from 'react'
import Hls from 'hls.js'
import { useAppStore } from '../../../store/useAppStore'
import { opensThere, useConnectStore } from '../../../connect/useConnectStore'
import { wantsAudioPlaylist } from '../../../player/audioPlaylist'
import { musicLog } from '../../../player/diagnostics'
import { hlsAudioTrackKind, pickHlsAudioTrack } from '../../../utils/languages'
import {
  getPlayableHlsQualities, pickDefaultStream,
  pickPreferredHlsLevel, pickProgressiveFallback, pickAudioStream,
  proxyMediaUrl, isHlsSource, normalizePreferredQuality,
} from '../../../utils/playback'
import { findSoundPlaylist } from './soundPlaylist'
import type { HlsQualityOption } from '../../../utils/playback'
import type { StreamModel, StreamUrl } from '../../../types'

/** Why the adaptive stream was given up: what plays instead has a picture, or is only the sound */
export type FallbackNotice = 'progressive' | 'sound'

/** After this much moving playback, an error is a new incident, and the chosen quality comes back */
const RECOVERED_AFTER_SECONDS = 10

/**
 * The level to try when the one at [failing] can't be decoded: the next lower playable one, else the next higher.
 * Another quality of the same video has its own segments, so a broken one is left behind (#271).
 */
function otherLevel(hls: Hls, failing: number): number | null {
  const qualities = getPlayableHlsQualities(hls.levels.map((level, levelIndex) => ({ ...level, levelIndex })))
  const height = hls.levels[failing]?.height
  if (!height) return null
  const found = [...qualities].reverse().find(q => q.height < height) ?? qualities.find(q => q.height > height)
  return found?.levelIndex ?? null
}

type HlsAudioTrack = {
  id: number
  name: string
  lang?: string
  audioCodec?: string
  default: boolean
  autoselect: boolean
}

interface Options {
  videoRef: RefObject<HTMLVideoElement>
  stream: StreamModel | undefined
  contentKey: string
  /** Bumped to rebuild the player from freshly fetched links */
  reloadNonce: number
  /** The remote card is shown instead of a <video> */
  showRemote: boolean
  /** The video moved to another device; its paused player is still here, under the card */
  movedAway: boolean
  /** The other device dropped the video: the player comes back paused */
  heldPaused: boolean
  /** The sound-only element leads: this <video> neither plays nor downloads (#245) */
  leadingRef: RefObject<boolean>
  /** Paused from the lock screen: a source that only arrives after the return stays paused too */
  stayPausedRef: MutableRefObject<boolean>
  /** The speed is a watch party's: the viewer's own is neither set nor saved */
  sharedSpeed?: boolean
}

/** A play() the browser turned down. One cut short by the next source is not news. */
function startRefused(error: unknown) {
  const name = (error as DOMException)?.name ?? '?'
  if (name !== 'AbortError') musicLog('video: start refused', { error: name, hidden: document.visibilityState === 'hidden' })
}

/** Plays [url] on the element, and empties the element again on clean-up so nothing of it is left for the next video */
function playAddress(video: HTMLVideoElement, url: string, start: boolean, contentKey: string) {
  video.autoplay = start
  video.src = url
  // autoPlay would start it too, but only play() right after a tap lets iPhone start the videos after this one.
  // Not when the video belongs on another device: this page is about to become its remote.
  if (start && !opensThere(useConnectStore.getState(), contentKey)) startPlaying(video).catch(startRefused)
  return () => {
    // Taken off the page: left as it is, so the position can still be saved
    if (!video.isConnected) return
    video.removeAttribute('src')
    video.load()
  }
}

export function useWatchSource({ videoRef, stream, contentKey, reloadNonce, showRemote, movedAway, heldPaused, leadingRef, stayPausedRef, sharedSpeed = false }: Options) {
  const {
    volume, setVolume,
    playbackRate, setPlaybackRate,
    preferredQuality, setPreferredQuality,
    audioLanguages,
    backgroundAudioMode, setBackgroundAudioMode,
  } = useAppStore()

  const hlsRef = useRef<Hls | null>(null)
  // Audio only can find its sound after the video moved to another device: the new source then stays paused
  const mayStartRef = useRef(true)
  mayStartRef.current = !movedAway && !heldPaused
  // Read at the time: the sound takes over between renders
  const mayStart = () => mayStartRef.current && !leadingRef.current && !stayPausedRef.current
  /** Where the next <video> starts; applied once it has loaded its metadata */
  const pendingPlaybackPositionRef = useRef<number | null>(null)

  const [selectedStream, setSelectedStream] = useState<StreamUrl | null>(null)
  const [useHls, setUseHls] = useState(false)
  const [hlsSourceUrl, setHlsSourceUrl] = useState<string | null>(null)
  const [hlsQualities, setHlsQualities] = useState<HlsQualityOption[]>([])
  const [selectedHlsQuality, setSelectedHlsQuality] = useState<number | 'auto'>('auto')
  const [hlsAudioTracks, setHlsAudioTracks] = useState<HlsAudioTrack[]>([])
  const [selectedHlsAudioTrack, setSelectedHlsAudioTrack] = useState<number | null>(null)
  const [hlsFallbackNotice, setHlsFallbackNotice] = useState<FallbackNotice | null>(null)
  const [directPlaybackFallback, setDirectPlaybackFallback] = useState(false)
  const [mediaError, setMediaError] = useState(false)
  /** The HLS source is the video's sound alone (see soundPlaylist.ts) */
  const [soundPlaylist, setSoundPlaylist] = useState(false)
  /** Opened with Audio only on: the sound's address is being looked up, there is nothing to play yet */
  const [findingSound, setFindingSound] = useState(false)
  /** Bumped by every choice of source, so a sound lookup that ends later is dropped */
  const sourceChoiceRef = useRef(0)
  /** The quality level the person chose (-1: Auto), and whether another one is playing for the moment */
  const chosenLevelRef = useRef(-1)
  const steppedAsideRef = useRef(false)
  /** A recovery put off because the sound was leading; done when the picture loads again */
  const pendingRecoveryRef = useRef<(() => void) | null>(null)
  const soundPlaylistRef = useRef(false)
  soundPlaylistRef.current = soundPlaylist
  const playSoundRef = useRef<(file: StreamUrl, languages: string[]) => Promise<void>>()

  const playbackSourceUrl = useMemo(() => {
    if (useHls && hlsSourceUrl) return hlsSourceUrl
    return selectedStream?.url ?? ''
  }, [useHls, hlsSourceUrl, selectedStream?.url])

  const playbackUrl = playbackSourceUrl ? proxyMediaUrl(playbackSourceUrl, stream?.title) : ''
  const effectivePlaybackUrl = directPlaybackFallback ? playbackSourceUrl : playbackUrl
  const isYoutubeHls = stream?.service === 'youtube' && Boolean(hlsSourceUrl) && useHls
  // Changes with whatever the <video> plays, and when the element itself comes or goes. The effects that attach to
  // it (the source, subtitles, Up next, device reporting) are keyed on it. The element is NOT: iPhone only lets an
  // element that was once started by a tap start by itself, so the next video must reuse it (#241).
  // '#loading' empties the player while the next video loads; '#remote' is a video that plays on another device.
  const videoElementKey = `${useHls ? 'hls' : effectivePlaybackUrl}${soundPlaylist ? '-sound' : ''}-${contentKey}#${reloadNonce}${showRemote ? '#remote' : ''}${stream ? '' : '#loading'}`

  const preferredQualityRef = useRef(preferredQuality)
  preferredQualityRef.current = preferredQuality

  const applyHlsQuality = useCallback((hlsInstance: Hls | null, desired: number | 'auto') => {
    if (!hlsInstance) return

    if (desired === 'auto') {
      hlsInstance.startLevel = -1
      hlsInstance.currentLevel = -1
      hlsInstance.nextLevel = -1
      return
    }

    hlsInstance.startLevel = desired
    hlsInstance.currentLevel = desired
    hlsInstance.nextLevel = desired
  }, [])

  /** Remember where we are so the next stream continues from here (one that never started leaves the earlier position) */
  const keepPosition = useCallback(() => {
    const video = videoRef.current
    if (video && Number.isFinite(video.currentTime) && video.currentTime > 0) {
      pendingPlaybackPositionRef.current = video.currentTime
    }
  }, [])

  const fallbackFromHls = useCallback(() => {
    if (!stream) return
    keepPosition()
    // Read, not subscribed to: turning Audio only on must not rebuild the player before the sound is there
    const { backgroundAudioMode: soundOnly, audioLanguages: languages } = useAppStore.getState()
    const file = soundOnly ? null : pickProgressiveFallback(stream, preferredQualityRef.current)
    // YouTube often has no file with both picture and sound: then only the sound is left, and the page says so
    const picture = file && stream.videoStreams.includes(file) ? file : null
    const sound = picture ? null : pickAudioStream(stream, languages)

    sourceChoiceRef.current++
    setHlsQualities([])
    setHlsAudioTracks([])
    setSelectedHlsAudioTrack(null)
    setSelectedHlsQuality('auto')
    setHlsFallbackNotice(picture || soundOnly ? 'progressive' : 'sound')

    // Not again when it is YouTube's HLS sound that failed: then its plain file
    if (!picture && sound && !soundPlaylistRef.current) {
      applySource({ stream: null, useHls: false, hlsUrl: null })
      setFindingSound(true)
      void playSoundRef.current?.(sound, languages)
      return
    }

    const fallback = picture ?? sound
    setSelectedStream(fallback)
    setSoundPlaylist(false)
    setUseHls(false)
    setHlsSourceUrl(null)
    if (!fallback) setMediaError(true)
  }, [stream])

  useEffect(() => {
    setDirectPlaybackFallback(false)
    setMediaError(false)
  }, [playbackUrl])

  /** The usual source, or the plain sound file */
  const applySource = (picked: ReturnType<typeof pickDefaultStream>) => {
    sourceChoiceRef.current++
    setFindingSound(false)
    setSoundPlaylist(false)
    setSelectedStream(picked.stream)
    setUseHls(picked.useHls)
    setHlsSourceUrl(picked.hlsUrl)
    setHlsAudioTracks([])
    setSelectedHlsAudioTrack(null)
  }

  /** Audio only: YouTube's sound as HLS, else the plain [file]. What is playing goes on until the sound is found. */
  const playSound = async (file: StreamUrl, languages: string[]) => {
    const plain = { stream: { ...file, isVideoOnly: false }, useHls: isHlsSource(file.url, file.format), hlsUrl: null }
    if (stream?.service !== 'youtube' || !stream.hlsUrl) {
      keepPosition()
      applySource(plain)
      return
    }
    const choice = ++sourceChoiceRef.current
    const sound = await findSoundPlaylist(stream.hlsUrl, languages)
    if (choice !== sourceChoiceRef.current) return
    keepPosition()
    if (!sound) {
      applySource(plain)
    } else if (wantsAudioPlaylist(document.createElement('video'))) {
      // Safari plays it itself, which goes on with the phone locked; the server sends its links through the proxy
      applySource({ stream: { ...plain.stream, url: `/api/hls?url=${encodeURIComponent(sound)}` }, useHls: false, hlsUrl: null })
      setSoundPlaylist(true)
    } else {
      applySource({ stream: plain.stream, useHls: true, hlsUrl: sound })
      setSoundPlaylist(true)
    }
  }

  playSoundRef.current = playSound

  // ─────────────────────────────────────────────────────────
  // On stream load: pick best quality stream + restore resume position
  // ─────────────────────────────────────────────────────────
  useEffect(() => {
    if (!stream) return
    // Another video: what was said about the last one doesn't count
    if (!leadingRef.current) stayPausedRef.current = false

    // Read, not subscribed to: the Audio only button switches the stream itself and keeps the position
    const { backgroundAudioMode: soundOnly, audioLanguages: languages } = useAppStore.getState()
    setHlsFallbackNotice(null)
    const sound = soundOnly ? pickAudioStream(stream, languages) : null
    if (sound) {
      applySource({ stream: null, useHls: false, hlsUrl: null })
      setFindingSound(true)
      void playSound(sound, languages)
    } else {
      applySource(pickDefaultStream(stream, preferredQuality))
    }
    return () => { sourceChoiceRef.current++ }
  }, [stream?.id, preferredQuality, reloadNonce])

  // HLS playback (YouTube adaptive streams and existing HLS sources)
  useEffect(() => {
    const video = videoRef.current
    if (!video || !playbackUrl || !useHls || !stream) return

    if (!isYoutubeHls && video.canPlayType('application/vnd.apple.mpegurl')) {
      return playAddress(video, playbackUrl, mayStart(), contentKey)
    }

    if (!Hls.isSupported()) {
      fallbackFromHls()
      return
    }

    const hls = new Hls({
      ...(leadingRef.current ? { autoStartLoad: false } : {}),
      xhrSetup: (xhr, url) => {
        xhr.open('GET', proxyMediaUrl(url, stream?.title), true)
      },
    })
    hlsRef.current = hls
    let networkRecoveryAttempts = 0
    let mediaRecoveryAttempts = 0
    chosenLevelRef.current = -1
    steppedAsideRef.current = false
    pendingRecoveryRef.current = null

    // Playback that goes on for a while ends an incident. Time that moves counts: not paused, buffering or a jump
    let moved = 0
    let lastTime: number | null = null
    let wantsPlay = mayStart()
    const onPlay = () => { wantsPlay = true }
    // The browser also pauses a video it can no longer decode: that says nothing about what the person wants
    const onPause = () => { if (!video.error) wantsPlay = false }
    const onSeeking = () => { lastTime = null }
    const onTimeUpdate = () => {
      const step = lastTime === null || video.paused ? 0 : video.currentTime - lastTime
      lastTime = video.currentTime
      if (step <= 0 || step > 2) return
      moved += step
      if (moved < RECOVERED_AFTER_SECONDS) return
      networkRecoveryAttempts = 0
      mediaRecoveryAttempts = 0
      if (!steppedAsideRef.current) return
      steppedAsideRef.current = false
      // nextLevel: the change happens where a segment starts
      hls.nextLevel = chosenLevelRef.current
      musicLog('video: back to the chosen quality')
    }
    video.addEventListener('play', onPlay)
    video.addEventListener('pause', onPause)
    video.addEventListener('seeking', onSeeking)
    video.addEventListener('timeupdate', onTimeUpdate)

    const recoverMedia = (level: number | null) => {
      setMediaError(false)
      video.autoplay = wantsPlay && mayStart()
      if (level !== null) {
        hls.loadLevel = level
        steppedAsideRef.current = true
      }
      hls.recoverMediaError()
    }
    let preferredAudioTrackSelected = false

    const updateAudioTracks = (tracks: typeof hls.audioTracks) => {
      const audioTracks = tracks.map(track => ({
        id: track.id,
        name: track.name,
        lang: track.lang,
        audioCodec: track.audioCodec,
        default: track.default,
        autoselect: track.autoselect,
      }))
      setHlsAudioTracks(audioTracks)

      if (preferredAudioTrackSelected || audioTracks.length === 0) return
      // Preferred audio languages from Settings, then the original track
      const candidates = tracks.map(track => ({ ...track, attrs: { ...track.attrs } }))
      const preferredTrack = pickHlsAudioTrack(candidates, useAppStore.getState().audioLanguages)
      if (!preferredTrack) return
      // Kept in the diagnostics log so a wrong language can be looked at later
      musicLog('video audio', candidates.map(t => [
        t.id, t.lang ?? '?', hlsAudioTrackKind(t), t.attrs['YT-EXT-AUDIO-CONTENT-ID'] ?? '-',
        t.default ? 'default' : '', JSON.stringify(t.name),
      ].filter(part => part !== '').join(':')).join(' | ') + ` → picked ${preferredTrack.id}`)
      preferredAudioTrackSelected = true
      setSelectedHlsAudioTrack(preferredTrack.id)
      if (hls.audioTrack !== preferredTrack.id) hls.audioTrack = preferredTrack.id
    }

    hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, (_event, data) => {
      updateAudioTracks(data.audioTracks)
    })

    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      if (soundPlaylist) { // one sound, no qualities to choose from
        if (mayStart()) startPlaying(video).catch(startRefused)
        return
      }
      updateAudioTracks(hls.audioTracks)
      const qualities = getPlayableHlsQualities(
        hls.levels.map((level, levelIndex) => ({ ...level, levelIndex })),
      )
      setHlsQualities(qualities)

      if (qualities.length === 0) {
        fallbackFromHls()
        return
      }

      if (isYoutubeHls) {
        const nextPreferred = normalizePreferredQuality(preferredQuality)
        if (nextPreferred === 'auto') {
          applyHlsQuality(hls, 'auto')
          setSelectedHlsQuality('auto')
        } else {
          const preferredLevelIndex = pickPreferredHlsLevel(
            hls.levels.map((level, levelIndex) => ({ ...level, levelIndex })),
            preferredQuality,
          )
          const preferredHeight = qualities.find(q => q.levelIndex === preferredLevelIndex)?.height
            ?? qualities[0].height

          applyHlsQuality(hls, preferredLevelIndex)
          chosenLevelRef.current = preferredLevelIndex
          setSelectedHlsQuality(preferredHeight)
        }
      }

      if (mayStart()) startPlaying(video).catch(startRefused)
    })
    hls.on(Hls.Events.ERROR, (_event, data) => {
      if (!data.fatal) return
      moved = 0
      lastTime = null
      const failing = data.frag?.level ?? (hls.currentLevel >= 0 ? hls.currentLevel : hls.loadLevel)
      const said = (step: string) => musicLog('video: playback error', {
        type: data.type, details: data.details, at: Math.round(video.currentTime),
        height: hls.levels[failing]?.height, step,
      })

      if (data.type === Hls.ErrorTypes.NETWORK_ERROR && networkRecoveryAttempts === 0) {
        networkRecoveryAttempts += 1
        said('load again')
        hls.startLoad()
        return
      }
      if (data.type === Hls.ErrorTypes.MEDIA_ERROR && leadingRef.current) {
        // The sound is playing by itself: nothing may load or start here until the picture is wanted again
        said('wait for the picture')
        pendingRecoveryRef.current = () => recoverMedia(null)
        return
      }
      if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRecoveryAttempts === 0) {
        mediaRecoveryAttempts += 1
        said('rebuild')
        recoverMedia(null)
        return
      }
      if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRecoveryAttempts === 1 && !soundPlaylist) {
        const other = otherLevel(hls, failing)
        if (other !== null) {
          mediaRecoveryAttempts += 1
          said(`change to ${hls.levels[other].height}p`)
          recoverMedia(other)
          return
        }
      }

      said('give up')
      fallbackFromHls()
    })

    video.autoplay = mayStart()
    hls.loadSource(playbackUrl)
    hls.attachMedia(video)

    return () => {
      video.removeEventListener('play', onPlay)
      video.removeEventListener('pause', onPause)
      video.removeEventListener('seeking', onSeeking)
      video.removeEventListener('timeupdate', onTimeUpdate)
      if (hlsRef.current === hls) hlsRef.current = null
      hls.destroy()
      // hls.js turns AirPlay off on iPhone; the next source on this element may be able to use it
      video.disableRemotePlayback = false
    }
  }, [playbackUrl, useHls, isYoutubeHls, stream?.title, fallbackFromHls, soundPlaylist, videoElementKey])

  // Any other source. Not a src attribute in the page: React would set it before the HLS player above has let go
  // of the element, and hls.js would then remove it again on iPhone.
  useEffect(() => {
    const video = videoRef.current
    if (!video || !effectivePlaybackUrl || useHls || !stream) return
    return playAddress(video, effectivePlaybackUrl, mayStart(), contentKey)
  }, [effectivePlaybackUrl, useHls, videoElementKey])

  // ─────────────────────────────────────────────────────────
  // Sync volume and playback rate from stored preferences
  // ─────────────────────────────────────────────────────────
  useEffect(() => {
    if (!videoRef.current) return
    videoRef.current.volume = volume
    if (sharedSpeed) return
    // A new source goes back to the default speed, so that has to be the chosen one too
    videoRef.current.defaultPlaybackRate = playbackRate
    videoRef.current.playbackRate = playbackRate
  }, [videoElementKey, volume, playbackRate, sharedSpeed])

  // ─────────────────────────────────────────────────────────
  // Volume + playback rate change handlers (persist to store)
  // ─────────────────────────────────────────────────────────
  const handleVolumeChange = () => {
    if (videoRef.current) setVolume(videoRef.current.volume)
  }

  const handleRateChange = () => {
    if (videoRef.current && !sharedSpeed) setPlaybackRate(videoRef.current.playbackRate)
  }

  // The sound in the same language as the audio track playing in video mode, if we know it
  const currentTrack = hlsAudioTracks.find(t => t.id === selectedHlsAudioTrack)
  const soundLanguages = currentTrack?.lang ? [currentTrack.lang, ...audioLanguages] : audioLanguages

  /** The adaptive stream stops and resumes downloading, while the video's sound plays on its own (#245) */
  const stopLoad = useCallback(() => {
    const hls = hlsRef.current
    if (!hls) return
    // Also one that hasn't read its playlist yet, and would start by itself when it has
    hls.config.autoStartLoad = false
    hls.stopLoad()
  }, [])
  const startLoad = useCallback((position?: number) => {
    const hls = hlsRef.current
    if (!hls) return
    pendingRecoveryRef.current?.()
    pendingRecoveryRef.current = null
    if (position === undefined) { hls.startLoad(); return }
    // One that hasn't read its playlist yet ignores the argument and takes this
    hls.config.startPosition = position
    hls.startLoad(position)
  }, [])

  // ─────────────────────────────────────────────────────────
  // Background audio mode — switch to audio-only stream
  // ─────────────────────────────────────────────────────────
  const handleBackgroundAudio = () => {
    if (!stream) return
    const newMode = !backgroundAudioMode
    setBackgroundAudioMode(newMode)

    if (newMode && stream.audioStreams.length > 0) {
      void playSound(pickAudioStream(stream, soundLanguages) ?? stream.audioStreams[0], soundLanguages)
    } else if (!newMode) {
      keepPosition()
      applySource(pickDefaultStream(stream, preferredQuality))
    }
  }

  /** A quality of the adaptive stream, or Auto */
  const chooseHlsQuality = (choice: HlsQualityOption | 'auto') => {
    applyHlsQuality(hlsRef.current, choice === 'auto' ? 'auto' : choice.levelIndex)
    // The person's choice wins over the one waiting to come back
    chosenLevelRef.current = choice === 'auto' ? -1 : choice.levelIndex
    steppedAsideRef.current = false
    setSelectedHlsQuality(choice === 'auto' ? 'auto' : choice.height)
    setPreferredQuality(choice === 'auto' ? 'auto' : `${choice.height}p`)
  }

  /** One of the progressive streams */
  const chooseStream = (s: StreamUrl) => {
    keepPosition()
    applySource({ stream: s, useHls: isHlsSource(s.url, s.format), hlsUrl: null })
  }

  /** The <video> could not play its address: try the plain sound file or the link directly once, then give up */
  const handleError = () => {
    if (soundPlaylist && !useHls) {
      fallbackFromHls()
    } else if (!useHls && !directPlaybackFallback && playbackSourceUrl) {
      setDirectPlaybackFallback(true)
    } else {
      setMediaError(true)
    }
  }

  return {
    selectedStream, useHls, isYoutubeHls, playbackUrl, effectivePlaybackUrl, videoElementKey,
    hlsQualities, selectedHlsQuality, chooseHlsQuality, chooseStream,
    hlsFallbackNotice, mediaError, findingSound, backgroundAudioMode, pendingPlaybackPositionRef,
    handleError, handleVolumeChange, handleRateChange, handleBackgroundAudio,
    soundLanguages, stopLoad, startLoad,
  }
}
