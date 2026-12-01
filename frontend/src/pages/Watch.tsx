/**
 * Watch.tsx
 *
 * The video watch page. Handles:
 * - Video playback with quality selection
 * - Subtitle track switching
 * - Picture-in-Picture (PiP)
 * - Background audio mode (audio-only stream)
 * - SponsorBlock auto-skip (if enabled in Settings)
 * - Resume position (restores where you left off)
 * - Add to watchlist
 * - Add to playlist (via modal)
 * - Subscribe / unsubscribe to channel
 * - Download video
 * - Comments section
 * - Related videos sidebar
 */

import { useParams, useSearchParams, Link, useNavigate } from 'react-router-dom'
import { useEffect, useRef, useState, useCallback, useMemo } from 'react'
import Hls from 'hls.js'
import {
  useStream, useComments, useAddToHistory,
  useSubscribe, useSubscriptions, useUnsubscribe,
  useHistory, useAddToWatchlist, useWatchlist,
  useRemoveFromWatchlist, useStartDownload
} from '../hooks'
import { useSponsorBlock } from '../hooks/useSponsorBlock'
import VideoCard from '../components/video/VideoCard'
import SponsorBlockTrack from '../components/video/SponsorBlockTrack'
import PlayerControls from '../components/video/PlayerControls'
import { SaveVideoButton } from '../offline/SaveButtons'
import { useAuth } from '../components/auth/AuthGate'
import { apiErrorMessage, connectApi } from '../api/client'
import { usePlayerBridge, hasPendingPosition } from '../connect/usePlayerBridge'
import { selectRemoteActive, useConnectStore } from '../connect/useConnectStore'
import RemotePlayerCard from '../connect/RemotePlayerCard'
import DevicePicker from '../connect/DevicePicker'
import TapForSound from '../connect/TapForSound'
import UpNextOverlay from '../connect/UpNextOverlay'
import QueuePanel from '../connect/QueuePanel'
import ChapterList from '../components/video/ChapterList'
import { pickUpNext, useQueue, useQueueActions, type UpNext } from '../connect/queue'
import { isWatched } from '../utils/watched'
import { watchPath } from '../utils/playback'
import type { ConnectVideo } from '../connect/types'
import { LoadingSpinner, ErrorMessage } from '../components/common'
import AddToPlaylistModal from '../components/playlist/AddToPlaylistModal'
import { useAppStore } from '../store/useAppStore'
import { ORIGINAL, pickByLanguage } from '../utils/languages'
import {
  ThumbsUp, Download, BookmarkPlus, BookmarkCheck,
  Bell, BellOff, ListVideo, PictureInPicture2,
  Headphones, SkipForward, MonitorSpeaker,
} from 'lucide-react'
import type { StreamUrl, SubtitleTrack } from '../types'
import {
  getPlayableHlsQualities, pickDefaultStream,
  pickPreferredHlsLevel, pickProgressiveFallback, pickDownloadStreams, pickAudioStream, pickSubtitle,
  proxyMediaUrl, isHlsSource, normalizePreferredQuality,
} from '../utils/playback'
import type { HlsQualityOption } from '../utils/playback'

type HlsAudioTrack = {
  id: number
  name: string
  lang?: string
  audioCodec?: string
  default: boolean
  autoselect: boolean
}

export default function Watch() {
  const { id } = useParams<{ id: string }>()
  const [searchParams] = useSearchParams()
  // Support both /watch/:id (YouTube) and /watch?url= (any service)
  const contentUrl = searchParams.get('url') ?? (id ? `https://www.youtube.com/watch?v=${id}` : '')
  const youtubeVideoId =
    id ??
    contentUrl.match(/[?&]v=([^&]+)/)?.[1] ??
    ''

  // ─── Data fetching ────────────────────────────────────────
  const { data: stream, isLoading, isError, refetch, dataUpdatedAt } = useStream(contentUrl)
  // Bumped to rebuild the player from freshly fetched links (see reloadStream)
  const [reloadNonce, setReloadNonce] = useState(0)
  const { data: comments } = useComments(contentUrl)
  const { data: history, isFetchedAfterMount: historyFresh } = useHistory()
  const { data: watchlist } = useWatchlist()
  const { data: subscriptions } = useSubscriptions()

  // ─── Mutations ────────────────────────────────────────────
  const addToHistory = useAddToHistory()
  const addToWatchlist = useAddToWatchlist()
  const removeFromWatchlist = useRemoveFromWatchlist()
  const subscribe = useSubscribe()
  const unsubscribe = useUnsubscribe()
  const startDownload = useStartDownload()
  const { user } = useAuth()

  // ─── Global preferences from store ────────────────────────
  const {
    volume, setVolume,
    playbackRate, setPlaybackRate,
    preferredQuality, setPreferredQuality,
    subtitlesEnabled, setSubtitlesEnabled,
    subtitleLanguages,
    audioLanguages,
    backgroundAudioMode, setBackgroundAudioMode,
    sponsorBlockEnabled,
    hideShorts,
  } = useAppStore()

  // ─── Local UI state ───────────────────────────────────────
  const videoRef = useRef<HTMLVideoElement>(null)
  const playerShellRef = useRef<HTMLDivElement>(null)
  const [playerFullscreen, setPlayerFullscreen] = useState(false)
  const trackRef = useRef<HTMLTrackElement>(null)
  const hlsRef = useRef<Hls | null>(null)
  const pendingPlaybackPositionRef = useRef<number | null>(null)
  const restoredHistoryForRef = useRef<string | null>(null)
  const lastSavedSecondRef = useRef<number | null>(null)

  const [selectedStream, setSelectedStream] = useState<StreamUrl | null>(null)
  const [useHls, setUseHls] = useState(false)
  const [hlsSourceUrl, setHlsSourceUrl] = useState<string | null>(null)
  const [hlsQualities, setHlsQualities] = useState<HlsQualityOption[]>([])
  const [selectedHlsQuality, setSelectedHlsQuality] = useState<number | 'auto'>('auto')
  const [hlsAudioTracks, setHlsAudioTracks] = useState<HlsAudioTrack[]>([])
  const [selectedHlsAudioTrack, setSelectedHlsAudioTrack] = useState<number | null>(null)
  const [hlsFallbackNotice, setHlsFallbackNotice] = useState(false)
  const [selectedSubtitle, setSelectedSubtitle] = useState<SubtitleTrack | null>(null)
  const [directPlaybackFallback, setDirectPlaybackFallback] = useState(false)
  const [mediaError, setMediaError] = useState(false)
  const [showComments, setShowComments] = useState(false)
  const [showPlaylistModal, setShowPlaylistModal] = useState(false)
  const [isPiP, setIsPiP] = useState(false)
  const [skippedCount, setSkippedCount] = useState(0) // how many segments skipped this session

  // ─── SponsorBlock ─────────────────────────────────────────
  const isYoutube = stream?.service === 'youtube'
  const { segments } = useSponsorBlock(
    isYoutube ? youtubeVideoId : '',
  )

  const contentKey = stream?.id ?? id ?? contentUrl

  const playbackSourceUrl = useMemo(() => {
    if (useHls && hlsSourceUrl) return hlsSourceUrl
    return selectedStream?.url ?? ''
  }, [useHls, hlsSourceUrl, selectedStream?.url])

  const playbackUrl = playbackSourceUrl ? proxyMediaUrl(playbackSourceUrl, stream?.title) : ''
  const effectivePlaybackUrl = directPlaybackFallback ? playbackSourceUrl : playbackUrl
  const isYoutubeHls = stream?.service === 'youtube' && Boolean(hlsSourceUrl) && useHls
  const videoElementKey = `${useHls ? `hls-${contentKey}` : effectivePlaybackUrl}#${reloadNonce}`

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
  const dataUpdatedAtRef = useRef(dataUpdatedAt)
  dataUpdatedAtRef.current = dataUpdatedAt

  // ─── Device playback (Spotify-style) ──────────────────────
  const connectVideo = useMemo<ConnectVideo | null>(() => stream ? {
    videoId: contentKey,
    url: stream.service === 'youtube' ? '' : contentUrl,
    title: stream.title,
    uploader: stream.uploader,
    thumbnailUrl: stream.thumbnailUrl,
    duration: stream.duration,
  } : null, [stream, contentKey, contentUrl])
  const { applyPendingLoad } = usePlayerBridge({
    videoRef,
    videoElementKey,
    reload: reloadStream,
    streamAgeMs: () => Date.now() - dataUpdatedAtRef.current,
    video: connectVideo,
    captions: stream && stream.subtitles.length > 0 ? { on: subtitlesEnabled, set: setSubtitlesEnabled } : null,
  })
  const remoteActive = useConnectStore(selectRemoteActive)
  const connectEnabled = useConnectStore(s => s.enabled)
  const pendingLoadId = useConnectStore(s => s.pendingLoad?.videoId)
  const [remoteFor, setRemoteFor] = useState<string | null>(null)
  const [showDevicePicker, setShowDevicePicker] = useState(false)
  const connectDecidedRef = useRef<string | null>(null)
  // Like Spotify: while another of your devices is playing, opening a video
  // plays it there, and this page becomes its remote
  useEffect(() => {
    if (!connectVideo || connectDecidedRef.current === contentKey) return
    connectDecidedRef.current = contentKey
    const connect = useConnectStore.getState()
    const remote = selectRemoteActive(connect)
    if (!remote || connect.pendingLoad?.videoId === contentKey) return
    setRemoteFor(contentKey)
    if (connect.playback?.video?.videoId !== contentKey) {
      connectApi.command({ type: 'load', video: connectVideo, play: true }, remote.id).catch(() => setRemoteFor(null))
    }
  }, [connectVideo, contentKey])
  const showRemote = Boolean(remoteActive && remoteFor === contentKey && pendingLoadId !== contentKey)
  useEffect(() => () => useConnectStore.getState().setNeedsTapForSound(false), [contentKey])

  // ─── Up next (queue, then autoplay) and chapters ──────────
  const navigate = useNavigate()
  const { data: queue = [] } = useQueue()
  const queueActions = useQueueActions()
  const autoplay = useAppStore(s => s.autoplay)
  const [upNext, setUpNext] = useState<UpNext | null>(null)
  const [playheadSecond, setPlayheadSecond] = useState(0)
  const upNextInputs = useRef({ queue, history, autoplay, hideShorts, stream, contentKey })
  upNextInputs.current = { queue, history, autoplay, hideShorts, stream, contentKey }
  useEffect(() => { setUpNext(null) }, [contentKey])
  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    const onEnded = () => {
      const { queue, history, autoplay, hideShorts, stream, contentKey } = upNextInputs.current
      if (!stream) return
      setUpNext(pickUpNext(queue, stream.relatedVideos, {
        currentId: contentKey, autoplay, hideShorts,
        isWatched: (id, duration) => isWatched(history?.find(h => h.videoId === id), duration),
      }))
    }
    const onTime = () => setPlayheadSecond(Math.floor(video.currentTime))
    // Seeking back or playing again dismisses "Up next"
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
    navigate(watchPath({ id: upNext.video.videoId, url: upNext.video.url || undefined }))
  }, [upNext, navigate, queueActions.remove])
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
    setDirectPlaybackFallback(false)
    setMediaError(false)
  }, [playbackUrl])

  // ─────────────────────────────────────────────────────────
  // On stream load: pick best quality stream + restore resume position
  // ─────────────────────────────────────────────────────────
  useEffect(() => {
    if (!stream) return

    const picked = pickDefaultStream(stream, preferredQuality)
    setSelectedStream(picked.stream)
    setUseHls(picked.useHls)
    setHlsSourceUrl(picked.hlsUrl)
    setHlsAudioTracks([])
    setSelectedHlsAudioTrack(null)
    setHlsFallbackNotice(false)
  }, [stream?.id, preferredQuality, reloadNonce])

  // Subtitles: pick from the preferred languages in Settings. Kept separate
  // from stream selection so turning CC on/off doesn't reload the video.
  useEffect(() => {
    if (!stream) return
    setSelectedSubtitle(subtitlesEnabled ? pickSubtitle(stream.subtitles, subtitleLanguages) : null)
  }, [stream?.id, subtitlesEnabled, subtitleLanguages.join(',')])

  // A <track> added after the video loaded isn't shown automatically (and
  // without the browser's own controls there's no CC menu), so turn it on.
  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    const apply = () => {
      const ours = trackRef.current?.track
      for (const track of Array.from(video.textTracks)) {
        track.mode = subtitlesEnabled && track === ours ? 'showing' : 'disabled'
      }
    }
    apply()
    const element = trackRef.current
    element?.addEventListener('load', apply)
    video.textTracks.addEventListener('addtrack', apply)
    return () => {
      element?.removeEventListener('load', apply)
      video.textTracks.removeEventListener('addtrack', apply)
    }
  }, [selectedSubtitle?.url, subtitlesEnabled, videoElementKey])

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
      const defaultTrack = audioTracks.find(track => track.default && track.autoselect)
        ?? audioTracks.find(track => track.default)
        ?? audioTracks[0]
      // Preferred audio languages from Settings, then the original track
      const preferredTrack = pickByLanguage(
        audioTracks,
        [...useAppStore.getState().audioLanguages, ORIGINAL],
        track => track.lang,
        track => /original/i.test(track.name) || track === defaultTrack,
      ) ?? defaultTrack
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
  }, [playbackUrl, useHls, isYoutubeHls, stream?.title, fallbackFromHls, reloadNonce])

  // ─────────────────────────────────────────────────────────
  // Restore resume position after video element loads
  // ─────────────────────────────────────────────────────────
  useEffect(() => {
    // Wait for History as it is now (not a cached copy from earlier, which may
    // be behind if you watched on another device)
    if (!videoRef.current || !contentKey || !history || !historyFresh) return
    // Only restore once per video. History is refetched every few seconds while
    // watching (we save progress), and re-running this on each refetch used to
    // seek back to the last saved second over and over. Stream switches
    // (quality, audio only) keep their position via pendingPlaybackPositionRef.
    if (restoredHistoryForRef.current === contentKey) return
    restoredHistoryForRef.current = contentKey
    // Sent from another device with its position: that wins over History
    if (hasPendingPosition(contentKey)) return

    // Find the last watch position for this video from history
    const entry = history.find(h => h.videoId === contentKey)
    // Skip resuming if it was watched to (nearly) the end, e.g. "Mark as watched"
    const finished = entry && stream?.duration && stream.duration > 0
      && entry.watchedSeconds >= stream.duration - 15
    if (entry && entry.watchedSeconds > 10 && !finished) {
      const video = videoRef.current
      if (video.readyState >= HTMLMediaElement.HAVE_METADATA) {
        if (!Number.isFinite(video.duration) || video.duration > entry.watchedSeconds) {
          video.currentTime = entry.watchedSeconds
        }
      } else {
        // Not loaded yet: the <video>'s onLoadedMetadata applies it. (This
        // used to wait with a one-off listener that was removed again as soon
        // as History reloaded, which it does right after opening a video, so
        // YouTube videos usually started from 0.)
        pendingPlaybackPositionRef.current = entry.watchedSeconds
      }
    }
  }, [playbackUrl, history, historyFresh, contentKey])

  // ─────────────────────────────────────────────────────────
  // Sync volume and playback rate from stored preferences
  // ─────────────────────────────────────────────────────────
  useEffect(() => {
    if (!videoRef.current) return
    videoRef.current.volume = volume
    videoRef.current.playbackRate = playbackRate
  }, [playbackUrl, volume, playbackRate])

  // ─────────────────────────────────────────────────────────
  // Add to history when video first loads. -1 = "just opened": the server
  // keeps any saved position instead of resetting it to 0 (resetting it here
  // used to wipe your progress before it could be restored).
  // ─────────────────────────────────────────────────────────
  useEffect(() => {
    if (stream && contentKey) {
      addToHistory.mutate({
        videoId: contentKey,
        title: stream.title,
        uploader: stream.uploader,
        thumbnailUrl: stream.thumbnailUrl,
        duration: stream.duration,
        watchedSeconds: -1,
        service: stream.service,
        url: contentUrl && contentUrl.startsWith('http') ? contentUrl : undefined,
      })
    }
  }, [stream?.id])

  // ─────────────────────────────────────────────────────────
  // Save the playback position: every 5 seconds while playing, and right
  // away when pausing, when the video ends, when leaving the page or
  // switching apps (so stopping at 4:33 doesn't come back as 4:30 or less).
  // ─────────────────────────────────────────────────────────
  const progressInfo = useRef<{ key: string; title: string; uploader: string; thumbnailUrl: string; duration: number; service: string } | null>(null)
  progressInfo.current = stream && contentKey
    ? { key: contentKey, title: stream.title, uploader: stream.uploader, thumbnailUrl: stream.thumbnailUrl, duration: stream.duration, service: stream.service }
    : null

  // mutate is stable across renders (the mutation object itself isn't)
  const saveToHistory = addToHistory.mutate
  const saveProgress = useCallback((seconds: number, viaBeacon = false) => {
    const info = progressInfo.current
    // Nothing worth saving yet, or not restored yet (don't overwrite it with 0)
    if (!info || seconds < 1 || restoredHistoryForRef.current !== info.key) return
    const payload = {
      videoId: info.key,
      title: info.title,
      uploader: info.uploader,
      thumbnailUrl: info.thumbnailUrl,
      duration: info.duration,
      watchedSeconds: Math.floor(seconds),
      service: info.service,
    }
    lastSavedSecondRef.current = payload.watchedSeconds
    if (viaBeacon) {
      // The page is going away: a keepalive request still completes
      void fetch('/api/history', {
        method: 'POST',
        keepalive: true,
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'ChruPipe' },
        body: JSON.stringify(payload),
      }).catch(() => {})
    } else {
      saveToHistory(payload)
    }
  }, [saveToHistory])

  const handleTimeUpdate = useCallback(() => {
    const video = videoRef.current
    if (!video) return
    // SponsorBlock skipping is handled by <SponsorBlockTrack> below the player
    const currentSec = Math.floor(video.currentTime)
    if (currentSec > 0 && currentSec % 5 === 0 && lastSavedSecondRef.current !== currentSec) {
      saveProgress(currentSec)
    }
  }, [saveProgress])

  // Pause / end / leaving the page / switching apps / navigating elsewhere
  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    const onPause = () => { if (!video.ended) saveProgress(video.currentTime) }
    const onEnded = () => saveProgress(Number.isFinite(video.duration) ? video.duration : video.currentTime)
    const onHide = () => { if (document.visibilityState === 'hidden') saveProgress(video.currentTime, true) }
    const onPageHide = () => saveProgress(video.currentTime, true)
    video.addEventListener('pause', onPause)
    video.addEventListener('ended', onEnded)
    document.addEventListener('visibilitychange', onHide)
    window.addEventListener('pagehide', onPageHide)
    return () => {
      video.removeEventListener('pause', onPause)
      video.removeEventListener('ended', onEnded)
      document.removeEventListener('visibilitychange', onHide)
      window.removeEventListener('pagehide', onPageHide)
      // Leaving this video (another video or another page in the app)
      if (!video.ended && video.currentTime > 0) saveProgress(video.currentTime, true)
    }
  }, [videoElementKey, saveProgress])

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
  // Picture-in-Picture toggle
  // ─────────────────────────────────────────────────────────
  const handlePiP = async () => {
    if (!videoRef.current) return

    try {
      if (document.pictureInPictureElement) {
        // Exit PiP if already active
        await document.exitPictureInPicture()
        setIsPiP(false)
      } else {
        // Request PiP — browser shows a small floating window
        await videoRef.current.requestPictureInPicture()
        setIsPiP(true)
      }
    } catch (err) {
      console.warn('[PiP] Not supported or denied:', err)
    }
  }

  // Listen for PiP exit via browser controls (not our button)
  useEffect(() => {
    const onPiPLeave = () => setIsPiP(false)
    document.addEventListener('leavepictureinpicture', onPiPLeave)
    return () => document.removeEventListener('leavepictureinpicture', onPiPLeave)
  }, [])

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

  // ─────────────────────────────────────────────────────────
  // Download handler
  // ─────────────────────────────────────────────────────────
  const handleDownload = async () => {
    if (!stream) return

    const chosenPreference = normalizePreferredQuality(preferredQuality)
    const downloadStreams = backgroundAudioMode
      ? { video: selectedStream, audio: null }
      : pickDownloadStreams(stream, chosenPreference)
    const downloadStream = downloadStreams.video ?? selectedStream

    if (!downloadStream) return
    // Subtitles in your preferred language (Settings), if the video has any
    const downloadSubtitle = pickSubtitle(stream.subtitles, subtitleLanguages)

    try {
      await startDownload.mutateAsync({
      videoId: stream.id,
      title: stream.title,
      uploader: stream.uploader,
      thumbnailUrl: stream.thumbnailUrl,
      streamUrl: downloadStream.url,
      audioStreamUrl: downloadStreams.video?.isVideoOnly ? downloadStreams.audio?.url : undefined,
      subtitleUrl: backgroundAudioMode ? undefined : downloadSubtitle?.url,
      subtitleLanguage: backgroundAudioMode ? undefined : downloadSubtitle?.languageCode,
      quality: downloadStream.quality,
      isAudioOnly: backgroundAudioMode,
      })
    } catch (error) {
      // e.g. over the download limit, or downloads turned off for this profile
      alert(apiErrorMessage(error, "Couldn't start the download"))
      return
    }
    alert('Download started! Check the Downloads page.')
  }

  // ─────────────────────────────────────────────────────────
  // Watchlist toggle
  // ─────────────────────────────────────────────────────────
  const watchlistEntry = watchlist?.find(w => w.videoId === contentKey)

  const handleWatchlistToggle = () => {
    if (!stream || !contentKey) return
    if (watchlistEntry) {
      removeFromWatchlist.mutate(watchlistEntry.id)
    } else {
      addToWatchlist.mutate({
        videoId: contentKey,
        title: stream.title,
        uploader: stream.uploader,
        thumbnailUrl: stream.thumbnailUrl,
        duration: stream.duration,
      })
    }
  }

  // ─────────────────────────────────────────────────────────
  // Subscribe / unsubscribe
  // ─────────────────────────────────────────────────────────
  const sub = subscriptions?.find(s =>
    s.channelId === stream?.uploaderUrl || s.channelUrl === stream?.uploaderUrl
  )

  const handleSubscribeToggle = () => {
    if (!stream || !stream.uploaderUrl) return
    if (sub) {
      unsubscribe.mutate(sub.id)
    } else {
      subscribe.mutate({
        channelId: stream.uploaderUrl,
        channelName: stream.uploader,
        channelUrl: stream.uploaderUrl,
        avatarUrl: stream.uploaderAvatarUrl ?? '',
      })
    }
  }

  // ─────────────────────────────────────────────────────────
  // Render
  // ─────────────────────────────────────────────────────────
  if (!contentUrl) {
    return <ErrorMessage message="No video URL provided." />
  }
  if (isLoading) return <LoadingSpinner text="Loading video..." />
  if (isError || !stream) return <ErrorMessage message="Could not load video." onRetry={refetch} />

  return (
    <div className="flex flex-col lg:flex-row gap-6 p-6 max-w-screen-2xl mx-auto">

      {/* ── Left column: player + info ────────────────────── */}
      <div className="flex-1 min-w-0">

        {/* ── Video player ──────────────────────────────── */}
        <div
          ref={playerShellRef}
          className={playerFullscreen
            ? 'fixed inset-0 z-[100] flex items-center justify-center bg-black'
            : 'relative'}
        >
        <div className={playerFullscreen
          ? 'relative h-full w-full bg-black'
          : 'aspect-video bg-black rounded-xl overflow-hidden relative'}
        >
          {showRemote && remoteActive ? (
            <RemotePlayerCard device={remoteActive} onPickDevice={() => setShowDevicePicker(true)} />
          ) : effectivePlaybackUrl ? (
            <video
              ref={videoRef}
              key={videoElementKey}
              src={useHls ? undefined : effectivePlaybackUrl}
              autoPlay
              playsInline
              className="w-full h-full"
              onTimeUpdate={handleTimeUpdate}
              onLoadedMetadata={() => {
                const pendingPosition = pendingPlaybackPositionRef.current
                const video = videoRef.current
                if (pendingPosition === null || !video) return
                video.currentTime = Number.isFinite(video.duration)
                  ? Math.min(pendingPosition, video.duration)
                  : pendingPosition
                pendingPlaybackPositionRef.current = null
              }}
              onCanPlay={applyPendingLoad}
              onVolumeChange={handleVolumeChange}
              onRateChange={handleRateChange}
              onError={() => {
                if (!useHls && !directPlaybackFallback && playbackSourceUrl) {
                  setDirectPlaybackFallback(true)
                } else {
                  setMediaError(true)
                }
              }}
            >
              {selectedSubtitle && subtitlesEnabled && (
                <track
                  key={selectedSubtitle.url}
                  ref={trackRef}
                  kind="subtitles"
                  src={`/api/subtitles?url=${encodeURIComponent(selectedSubtitle.url)}`}
                  srcLang={selectedSubtitle.languageCode}
                  label={selectedSubtitle.languageName}
                  default
                />
              )}
            </video>
          ) : (
            <div className="flex items-center justify-center h-full text-neutral-400">
              No playable stream found
            </div>
          )}

          {effectivePlaybackUrl && !showRemote && <TapForSound videoRef={videoRef} />}
          {upNext && !showRemote && (
            <UpNextOverlay next={upNext} onPlay={playUpNext} onCancel={() => setUpNext(null)} />
          )}
          {effectivePlaybackUrl && !showRemote && (
            <PlayerControls
              videoRef={videoRef}
              videoKey={videoElementKey ?? ''}
              shellRef={playerShellRef}
              fullscreen={playerFullscreen}
              onFullscreenChange={setPlayerFullscreen}
              segments={sponsorBlockEnabled && isYoutube ? segments : []}
              captions={stream.subtitles.length > 0
                ? { on: subtitlesEnabled, toggle: () => setSubtitlesEnabled(!subtitlesEnabled) }
                : undefined}
              chapters={stream.chapters}
            />
          )}

          {mediaError && (
            <div className="absolute inset-0 flex items-center justify-center bg-black/70 p-4 text-center text-sm text-white">
              This video could not be played. Try selecting another quality or retrying the page.
            </div>
          )}

        </div>

        {sponsorBlockEnabled && isYoutube && !showRemote && (
          <SponsorBlockTrack
            videoRef={videoRef}
            videoKey={videoElementKey ?? ''}
            segments={segments}
            onSkip={() => setSkippedCount(c => c + 1)}
          />
        )}
        </div>

        {hlsFallbackNotice && (
          <div role="status" className="mt-2 text-xs text-amber-400">
            Adaptive playback is unavailable. Using a progressive stream.
          </div>
        )}

        {/* ── Player toolbar ─────────────────────────────── */}
        <div className="mt-3 flex items-center gap-2 flex-wrap">

          {/* Picture-in-Picture */}
          {document.pictureInPictureEnabled && (
            <button
              onClick={handlePiP}
              title="Picture in Picture"
              className={`p-2 rounded-lg transition-colors text-sm flex items-center gap-1.5
                ${isPiP ? 'bg-red-600 text-white' : 'bg-neutral-800 text-neutral-300 hover:bg-neutral-700'}`}
            >
              <PictureInPicture2 size={15} />
              <span className="hidden sm:inline">PiP</span>
            </button>
          )}

          {/* Background audio mode */}
          {connectEnabled && (
            <button
              onClick={() => setShowDevicePicker(true)}
              title="Play on another device"
              className="p-2 rounded-lg transition-colors text-sm flex items-center gap-1.5 bg-neutral-800 text-neutral-300 hover:bg-neutral-700"
            >
              <MonitorSpeaker size={15} />
              <span className="hidden sm:inline">Devices</span>
            </button>
          )}
          {showDevicePicker && <DevicePicker onClose={() => setShowDevicePicker(false)} />}
          <button
            onClick={handleBackgroundAudio}
            title="Background audio only"
            className={`p-2 rounded-lg transition-colors text-sm flex items-center gap-1.5
              ${backgroundAudioMode ? 'bg-red-600 text-white' : 'bg-neutral-800 text-neutral-300 hover:bg-neutral-700'}`}
          >
            <Headphones size={15} />
            <span className="hidden sm:inline">{backgroundAudioMode ? 'Audio' : 'Audio only'}</span>
          </button>



          {/* SponsorBlock indicator (read-only — configure in Settings) */}
          {sponsorBlockEnabled && (
            <div
              title={`SponsorBlock active — ${skippedCount} segments skipped`}
              className="p-2 rounded-lg bg-yellow-600/20 text-yellow-400 text-sm
                         flex items-center gap-1.5 cursor-default"
            >
              <SkipForward size={15} />
              <span className="hidden sm:inline">SponsorBlock {skippedCount > 0 ? `(${skippedCount})` : ''}</span>
            </div>
          )}
        </div>

        {/* ── Quality selector ───────────────────────────── */}
        {isYoutubeHls && !backgroundAudioMode ? (
          <div className="mt-3 flex items-center gap-2 flex-wrap">
            <span className="text-xs text-neutral-400">Quality:</span>
            <button
              onClick={() => {
                applyHlsQuality(hlsRef.current, 'auto')
                setSelectedHlsQuality('auto')
                setPreferredQuality('auto')
              }}
              className={`text-xs px-2.5 py-1 rounded-lg transition-colors
                ${selectedHlsQuality === 'auto'
                  ? 'bg-red-600 text-white'
                  : 'bg-neutral-800 text-neutral-300 hover:bg-neutral-700'}`}
            >
              Auto
            </button>
            {hlsQualities.map(({ height, levelIndex }) => (
              <button
                key={height}
                onClick={() => {
                  applyHlsQuality(hlsRef.current, levelIndex)
                  setSelectedHlsQuality(height)
                  setPreferredQuality(`${height}p`)
                }}
                className={`text-xs px-2.5 py-1 rounded-lg transition-colors
                  ${selectedHlsQuality === height
                    ? 'bg-red-600 text-white'
                    : 'bg-neutral-800 text-neutral-300 hover:bg-neutral-700'}`}
              >
                {height}p
              </button>
            ))}
          </div>
        ) : stream.videoStreams.filter(s => !s.isVideoOnly).length > 0 && !backgroundAudioMode ? (
          <div className="mt-3 flex items-center gap-2 flex-wrap">
            <span className="text-xs text-neutral-400">Quality:</span>
            {stream.videoStreams
              .filter(s => !s.isVideoOnly)
              .map(s => (
                <button
                  key={s.url}
                  onClick={() => {
                    keepPosition()
                    setSelectedStream(s)
                    setUseHls(isHlsSource(s.url, s.format))
                    setHlsSourceUrl(null)
                  }}
                  className={`text-xs px-2.5 py-1 rounded-lg transition-colors
                    ${selectedStream?.url === s.url
                      ? 'bg-red-600 text-white'
                      : 'bg-neutral-800 text-neutral-300 hover:bg-neutral-700'}`}
                >
                  {s.quality}
                </button>
              ))}
          </div>
        ) : null}

        {/* ── Title and action buttons ───────────────────── */}
        <div className="mt-4">
          <h1 className="text-xl font-bold leading-snug">{stream.title}</h1>
          <ChapterList
            chapters={stream.chapters ?? []}
            currentTime={playheadSecond}
            onSeek={seconds => {
              const video = videoRef.current
              if (video) { video.currentTime = seconds; video.play().catch(() => {}) }
            }}
          />

          <div className="flex items-center justify-between mt-3 flex-wrap gap-3">
            {/* Channel link */}
            <Link
              to={`/channel?url=${encodeURIComponent(stream.uploaderUrl)}`}
              className="text-sm text-neutral-300 hover:text-primary transition-colors font-medium"
            >
              {stream.uploader}
            </Link>

            {/* Action buttons */}
            <div className="flex items-center gap-2 flex-wrap">

              {/* Subscribe / Unsubscribe */}
              <button
                onClick={handleSubscribeToggle}
                className={sub ? 'btn-secondary' : 'btn-primary'}
              >
                {sub
                  ? <><BellOff size={14} className="inline mr-1" />Subscribed</>
                  : <><Bell size={14} className="inline mr-1" />Subscribe</>
                }
              </button>

              {/* Watchlist toggle */}
              <button
                onClick={handleWatchlistToggle}
                title={watchlistEntry ? 'Remove from Watch later' : 'Save to Watch later'}
                className="btn-secondary"
              >
                {watchlistEntry
                  ? <BookmarkCheck size={14} className="inline mr-1 text-red-400" />
                  : <BookmarkPlus size={14} className="inline mr-1" />
                }
                {watchlistEntry ? 'Saved' : 'Save'}
              </button>

              {/* Add to playlist */}
              <button
                onClick={() => setShowPlaylistModal(true)}
                title="Add to playlist"
                className="btn-secondary"
              >
                <ListVideo size={14} className="inline mr-1" />
                Playlist
              </button>

              {/* Download */}
              {user.canDownload && (
              <button onClick={handleDownload} className="btn-secondary">
                <Download size={14} className="inline mr-1" />
                Download
              </button>
              )}

              {/* Save on this phone, to watch with no connection */}
              {user.canDownload && stream.service === 'youtube' && (
                <SaveVideoButton video={{
                  id: stream.id, title: stream.title, uploader: stream.uploader,
                  duration: stream.duration, thumbnailUrl: stream.thumbnailUrl,
                }} />
              )}
            </div>
          </div>
        </div>

        {/* ── Comments section ────────────────────────────── */}
        <div className="mt-6">
          <button
            onClick={() => setShowComments(!showComments)}
            className="btn-secondary"
          >
            <ThumbsUp size={14} className="inline mr-1.5" />
            {showComments ? 'Hide' : 'Show'} Comments
            {comments?.comments.length ? ` (${comments.comments.length})` : ''}
          </button>

          {showComments && (
            <div className="mt-4 space-y-5">
              {!comments?.comments.length && (
                <p className="text-neutral-400 text-sm">No comments available.</p>
              )}
              {comments?.comments.map(comment => (
                <div key={comment.id} className="flex gap-3">
                  <img
                    src={comment.authorAvatarUrl}
                    alt={comment.author}
                    className="w-8 h-8 rounded-full bg-neutral-800 shrink-0 object-cover"
                    onError={e => { (e.target as HTMLImageElement).style.display = 'none' }}
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-medium">{comment.author}</span>
                      {comment.isPinned && (
                        <span className="text-xs text-neutral-400 bg-neutral-800 px-1.5 py-0.5 rounded">
                          📌 Pinned
                        </span>
                      )}
                      {comment.isHeartedByUploader && (
                        <span className="text-xs text-red-400">❤️ Creator</span>
                      )}
                    </div>
                    <p className="text-sm text-neutral-300 mt-1 whitespace-pre-line">
                      {comment.text}
                    </p>
                    <div className="flex items-center gap-2 mt-1.5 text-xs text-neutral-500">
                      <ThumbsUp size={11} />
                      <span>{comment.likeCount.toLocaleString()}</span>
                      <span>· {comment.publishedDate}</span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* ── Right column: related videos ──────────────────── */}
      <div className="w-full lg:w-96 shrink-0">
        <QueuePanel />
        <h3 className="text-sm font-semibold text-neutral-400 mb-3 uppercase tracking-wide">
          {queue.length > 0 ? 'Related' : 'Up Next'}
        </h3>
        <div className="space-y-3">
          {stream.relatedVideos.filter(video => !(hideShorts && video.isShort)).map(video => (
            <VideoCard key={video.id} video={video} />
          ))}
        </div>
      </div>

      {/* ── Add to playlist modal (portal-style overlay) ──── */}
      {showPlaylistModal && stream && contentKey && (
        <AddToPlaylistModal
          videoId={contentKey}
          title={stream.title}
          uploader={stream.uploader}
          thumbnailUrl={stream.thumbnailUrl}
          duration={stream.duration}
          url={contentUrl}
          onClose={() => setShowPlaylistModal(false)}
        />
      )}
    </div>
  )
}
