/**
 * useWatchSource: what the watch page's <video> plays. The chosen stream and quality, the HLS player with its
 * recovery and fallbacks, the direct-link retry, Audio only, and the saved volume and speed.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import Hls from 'hls.js'
import { useAppStore } from '../../../store/useAppStore'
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
}

export function useWatchSource({ videoRef, stream, contentKey, reloadNonce, showRemote }: Options) {
  const {
    volume, setVolume,
    playbackRate, setPlaybackRate,
    preferredQuality, setPreferredQuality,
    audioLanguages,
    backgroundAudioMode, setBackgroundAudioMode,
  } = useAppStore()

  const hlsRef = useRef<Hls | null>(null)
  /** Where the next <video> starts; applied once it has loaded its metadata */
  const pendingPlaybackPositionRef = useRef<number | null>(null)

  const [selectedStream, setSelectedStream] = useState<StreamUrl | null>(null)
  const [useHls, setUseHls] = useState(false)
  const [hlsSourceUrl, setHlsSourceUrl] = useState<string | null>(null)
  const [hlsQualities, setHlsQualities] = useState<HlsQualityOption[]>([])
  const [selectedHlsQuality, setSelectedHlsQuality] = useState<number | 'auto'>('auto')
  const [hlsAudioTracks, setHlsAudioTracks] = useState<HlsAudioTrack[]>([])
  const [selectedHlsAudioTrack, setSelectedHlsAudioTrack] = useState<number | null>(null)
  const [hlsFallbackNotice, setHlsFallbackNotice] = useState(false)
  const [directPlaybackFallback, setDirectPlaybackFallback] = useState(false)
  const [mediaError, setMediaError] = useState(false)
  /** The HLS source is the video's sound alone (see soundPlaylist.ts) */
  const [soundPlaylist, setSoundPlaylist] = useState(false)
  /** Opened with Audio only on: the sound's address is being looked up, there is nothing to play yet */
  const [findingSound, setFindingSound] = useState(false)
  /** Bumped by every choice of source, so a sound lookup that ends later is dropped */
  const sourceChoiceRef = useRef(0)

  const playbackSourceUrl = useMemo(() => {
    if (useHls && hlsSourceUrl) return hlsSourceUrl
    return selectedStream?.url ?? ''
  }, [useHls, hlsSourceUrl, selectedStream?.url])

  const playbackUrl = playbackSourceUrl ? proxyMediaUrl(playbackSourceUrl, stream?.title) : ''
  const effectivePlaybackUrl = directPlaybackFallback ? playbackSourceUrl : playbackUrl
  const isYoutubeHls = stream?.service === 'youtube' && Boolean(hlsSourceUrl) && useHls
  // While this video plays on another device there is no <video> here. The effects that attach to the element
  // (HLS, subtitles, Up next, device reporting) are keyed on videoElementKey, so the key changes when the
  // element appears ("Play here instead") and they run again. The same goes for a video that is still loading:
  // without '#loading' the second HLS video in a row had the same key before and after its element appeared.
  const videoElementKey = `${useHls ? `hls-${contentKey}${soundPlaylist ? '-sound' : ''}` : effectivePlaybackUrl}#${reloadNonce}${showRemote ? '#remote' : ''}${stream ? '' : '#loading'}`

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
    const fallback = useAppStore.getState().backgroundAudioMode
      ? pickAudioStream(stream)
      : pickProgressiveFallback(stream, preferredQualityRef.current)

    sourceChoiceRef.current++
    setSelectedStream(fallback)
    setSoundPlaylist(false)
    setUseHls(false)
    setHlsSourceUrl(null)
    setHlsQualities([])
    setHlsAudioTracks([])
    setSelectedHlsAudioTrack(null)
    setSelectedHlsQuality('auto')
    setHlsFallbackNotice(true)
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

  // ─────────────────────────────────────────────────────────
  // On stream load: pick best quality stream + restore resume position
  // ─────────────────────────────────────────────────────────
  useEffect(() => {
    if (!stream) return

    // Read, not subscribed to: the Audio only button switches the stream itself and keeps the position
    const { backgroundAudioMode: soundOnly, audioLanguages: languages } = useAppStore.getState()
    setHlsFallbackNotice(false)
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
    if (!video || !playbackUrl || !useHls) return

    if (!isYoutubeHls && video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = playbackUrl
      return
    }

    if (!Hls.isSupported()) {
      fallbackFromHls()
      return
    }

    const hls = new Hls({
      xhrSetup: (xhr, url) => {
        xhr.open('GET', proxyMediaUrl(url, stream?.title), true)
      },
    })
    hlsRef.current = hls
    let networkRecoveryAttempts = 0
    let mediaRecoveryAttempts = 0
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
        video.play().catch(() => { })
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
          setSelectedHlsQuality(preferredHeight)
        }
      }

      video.play().catch(() => { })
    })
    hls.on(Hls.Events.ERROR, (_event, data) => {
      if (!data.fatal) return

      if (data.type === Hls.ErrorTypes.NETWORK_ERROR && networkRecoveryAttempts === 0) {
        networkRecoveryAttempts += 1
        hls.startLoad()
        return
      }
      if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRecoveryAttempts === 0) {
        mediaRecoveryAttempts += 1
        hls.recoverMediaError()
        return
      }

      fallbackFromHls()
    })

    hls.loadSource(playbackUrl)
    hls.attachMedia(video)

    return () => {
      if (hlsRef.current === hls) hlsRef.current = null
      hls.destroy()
    }
  }, [playbackUrl, useHls, isYoutubeHls, stream?.title, fallbackFromHls, soundPlaylist, reloadNonce, showRemote])

  // ─────────────────────────────────────────────────────────
  // Sync volume and playback rate from stored preferences
  // ─────────────────────────────────────────────────────────
  useEffect(() => {
    if (!videoRef.current) return
    videoRef.current.volume = volume
    videoRef.current.playbackRate = playbackRate
  }, [playbackUrl, volume, playbackRate, showRemote])

  // ─────────────────────────────────────────────────────────
  // Volume + playback rate change handlers (persist to store)
  // ─────────────────────────────────────────────────────────
  const handleVolumeChange = () => {
    if (videoRef.current) setVolume(videoRef.current.volume)
  }

  const handleRateChange = () => {
    if (videoRef.current) setPlaybackRate(videoRef.current.playbackRate)
  }

  // ─────────────────────────────────────────────────────────
  // Background audio mode — switch to audio-only stream
  // ─────────────────────────────────────────────────────────
  const handleBackgroundAudio = () => {
    if (!stream) return
    const newMode = !backgroundAudioMode
    setBackgroundAudioMode(newMode)

    if (newMode && stream.audioStreams.length > 0) {
      // Same language as the audio track playing in video mode, if we know it
      const currentTrack = hlsAudioTracks.find(t => t.id === selectedHlsAudioTrack)
      const languages = currentTrack?.lang ? [currentTrack.lang, ...audioLanguages] : audioLanguages
      void playSound(pickAudioStream(stream, languages) ?? stream.audioStreams[0], languages)
    } else if (!newMode) {
      keepPosition()
      applySource(pickDefaultStream(stream, preferredQuality))
    }
  }

  /** A quality of the adaptive stream, or Auto */
  const chooseHlsQuality = (choice: HlsQualityOption | 'auto') => {
    applyHlsQuality(hlsRef.current, choice === 'auto' ? 'auto' : choice.levelIndex)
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
  }
}
