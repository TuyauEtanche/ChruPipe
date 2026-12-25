/**
 * useWatchSource: what the watch page's <video> plays. The chosen stream and quality, the HLS player with its
 * recovery and fallbacks, the direct-link retry, Audio only, and the saved volume and speed.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import Hls from 'hls.js'
import { useAppStore } from '../../../store/useAppStore'
import { audioPlaylistUrl, wantsAudioPlaylist } from '../../../player/audioPlaylist'
import { musicLog } from '../../../player/diagnostics'
import { hlsAudioTrackKind, pickHlsAudioTrack } from '../../../utils/languages'
import {
  getPlayableHlsQualities, pickDefaultStream,
  pickPreferredHlsLevel, pickProgressiveFallback, pickAudioStream, pickStartStream,
  proxyMediaUrl, isHlsSource, normalizePreferredQuality,
} from '../../../utils/playback'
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
  const [audioPlaylistFailed, setAudioPlaylistFailed] = useState(false)
  const [mediaError, setMediaError] = useState(false)

  const playbackSourceUrl = useMemo(() => {
    if (useHls && hlsSourceUrl) return hlsSourceUrl
    return selectedStream?.url ?? ''
  }, [useHls, hlsSourceUrl, selectedStream?.url])

  const playbackUrl = playbackSourceUrl ? proxyMediaUrl(playbackSourceUrl, stream?.title) : ''
  // Audio only on an iPhone: YouTube's sound file as a playlist, since Safari can't play the plain file properly
  const audioPlaylist = useMemo(
    () => (!useHls && wantsAudioPlaylist(document.createElement('video')) ? audioPlaylistUrl(playbackUrl) : null),
    [useHls, playbackUrl],
  )
  const usesAudioPlaylist = audioPlaylist !== null && !audioPlaylistFailed
  const effectivePlaybackUrl = usesAudioPlaylist ? audioPlaylist : directPlaybackFallback ? playbackSourceUrl : playbackUrl
  const isYoutubeHls = stream?.service === 'youtube' && Boolean(hlsSourceUrl) && useHls
  // While this video plays on another device there is no <video> here. The effects that attach to the element
  // (HLS, subtitles, Up next, device reporting) are keyed on videoElementKey, so the key changes when the
  // element appears ("Play here instead") and they run again. The same goes for a video that is still loading:
  // without '#loading' the second HLS video in a row had the same key before and after its element appeared.
  const videoElementKey = `${useHls ? `hls-${contentKey}` : effectivePlaybackUrl}#${reloadNonce}${showRemote ? '#remote' : ''}${stream ? '' : '#loading'}`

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

  const fallbackFromHls = useCallback(() => {
    if (!stream) return
    const video = videoRef.current
    pendingPlaybackPositionRef.current = video && Number.isFinite(video.currentTime)
      ? video.currentTime
      : null
    const fallback = backgroundAudioMode
      ? pickAudioStream(stream)
      : pickProgressiveFallback(stream, preferredQualityRef.current)

    setSelectedStream(fallback)
    setUseHls(false)
    setHlsSourceUrl(null)
    setHlsQualities([])
    setHlsAudioTracks([])
    setSelectedHlsAudioTrack(null)
    setSelectedHlsQuality('auto')
    setHlsFallbackNotice(true)
    if (!fallback) setMediaError(true)
  }, [stream, backgroundAudioMode])

  useEffect(() => {
    setAudioPlaylistFailed(false)
    setDirectPlaybackFallback(false)
    setMediaError(false)
  }, [playbackUrl])

  // ─────────────────────────────────────────────────────────
  // On stream load: pick best quality stream + restore resume position
  // ─────────────────────────────────────────────────────────
  useEffect(() => {
    if (!stream) return

    // Read, not subscribed to: the Audio only button switches the stream itself and keeps the position
    const picked = pickStartStream(stream, {
      preferredQuality,
      backgroundAudio: useAppStore.getState().backgroundAudioMode,
      audioLanguages: useAppStore.getState().audioLanguages,
    })
    setSelectedStream(picked.stream)
    setUseHls(picked.useHls)
    setHlsSourceUrl(picked.hlsUrl)
    setHlsAudioTracks([])
    setSelectedHlsAudioTrack(null)
    setHlsFallbackNotice(false)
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
  }, [playbackUrl, useHls, isYoutubeHls, stream?.title, fallbackFromHls, reloadNonce, showRemote])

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
  /** Remember where we are so the next stream continues from here */
  const keepPosition = () => {
    const video = videoRef.current
    if (video && Number.isFinite(video.currentTime) && video.currentTime > 0) {
      pendingPlaybackPositionRef.current = video.currentTime
    }
  }

  const handleBackgroundAudio = () => {
    if (!stream) return
    keepPosition()
    const newMode = !backgroundAudioMode
    setBackgroundAudioMode(newMode)

    if (newMode && stream.audioStreams.length > 0) {
      // Same language as the audio track playing in video mode, if we know it
      const currentTrack = hlsAudioTracks.find(t => t.id === selectedHlsAudioTrack)
      const languages = currentTrack?.lang ? [currentTrack.lang, ...audioLanguages] : audioLanguages
      const bestAudio = pickAudioStream(stream, languages) ?? stream.audioStreams[0]
      setSelectedStream({ ...bestAudio, isVideoOnly: false })
      setHlsAudioTracks([])
      setSelectedHlsAudioTrack(null)
      setUseHls(isHlsSource(bestAudio.url, bestAudio.format))
      setHlsSourceUrl(null)
    } else if (!newMode) {
      const picked = pickDefaultStream(stream, preferredQuality)
      setSelectedStream(picked.stream)
      setUseHls(picked.useHls)
      setHlsSourceUrl(picked.hlsUrl)
      setHlsAudioTracks([])
      setSelectedHlsAudioTrack(null)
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
    setSelectedStream(s)
    setUseHls(isHlsSource(s.url, s.format))
    setHlsSourceUrl(null)
  }

  /** The <video> could not play its address: a playlist gives way to the plain file, then the link directly once */
  const handleError = () => {
    if (usesAudioPlaylist) {
      keepPosition()
      setAudioPlaylistFailed(true)
    } else if (!useHls && !directPlaybackFallback && playbackSourceUrl) {
      setDirectPlaybackFallback(true)
    } else {
      setMediaError(true)
    }
  }

  return {
    selectedStream, useHls, isYoutubeHls, playbackUrl, effectivePlaybackUrl, videoElementKey,
    hlsQualities, selectedHlsQuality, chooseHlsQuality, chooseStream,
    hlsFallbackNotice, mediaError, backgroundAudioMode, pendingPlaybackPositionRef,
    handleError, handleVolumeChange, handleRateChange, handleBackgroundAudio,
  }
}
