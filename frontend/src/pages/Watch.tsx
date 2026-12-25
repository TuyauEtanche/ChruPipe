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

import { isVisible } from '../utils/visibleVideos'
import { useParams, useSearchParams, useNavigate } from 'react-router-dom'
import { useEffect, useRef, useState, useCallback, useMemo } from 'react'
import Hls from 'hls.js'
import {
  useStream, useComments,
  useSubscribe, useSubscriptions, useUnsubscribe,
  useHistory, useAddToWatchlist, useWatchlist,
  useRemoveFromWatchlist,
} from '../hooks'
import { useSponsorBlock } from '../hooks/useSponsorBlock'
import VideoCard from '../components/video/VideoCard'
import { useHiddenIds, withoutHidden } from '../videoMenu/hiddenVideos'
import SponsorBlockTrack from '../components/video/SponsorBlockTrack'
import PlayerControls from '../components/video/PlayerControls'
import { SaveVideoButton } from '../offline/SaveButtons'
import { useAuth } from '../components/auth/AuthGate'
import { connectApi, videoUnavailableReason } from '../api/client'
import { usePlayerBridge } from '../connect/usePlayerBridge'
import { useWatchProgress } from '../hooks/useWatchProgress'
import { useRotateFullscreen } from '../hooks/useRotateFullscreen'
import { useAnimatedFullscreen } from '../hooks/useAnimatedFullscreen'
import { startSecondsParam } from '../features/podcast/podcast'
import { selectRemoteActive, useConnectStore } from '../connect/useConnectStore'
import RemotePlayerCard from '../connect/RemotePlayerCard'
import DevicePicker from '../connect/DevicePicker'
import TapForSound from '../connect/TapForSound'
import UpNextOverlay from '../connect/UpNextOverlay'
import QueuePanel from '../connect/QueuePanel'
import ChapterList from '../components/video/ChapterList'
import { fetchContext, loadContext, playlistNext, playlistPosition, playlistWatchPath } from '../playlist/playlistContext'
import PlaylistPanel from '../playlist/PlaylistPanel'
import { pickUpNext, useQueue, useQueueActions, type UpNext } from '../connect/queue'
import { isWatched } from '../utils/watched'
import { watchPath } from '../utils/playback'
import type { ConnectVideo } from '../connect/types'
import { LoadingSpinner, ErrorMessage } from '../components/common'
import AddToPlaylistModal from '../components/playlist/AddToPlaylistModal'
import { useAppStore } from '../store/useAppStore'
import { hlsAudioTrackKind, pickHlsAudioTrack } from '../utils/languages'
import { musicLog } from '../player/diagnostics'
import ChannelHeader from '../components/video/ChannelHeader'
import {
  ThumbsUp, BookmarkPlus, BookmarkCheck,
  Bell, BellOff, ListVideo, PictureInPicture2,
  Headphones, SkipForward, MonitorSpeaker,
} from 'lucide-react'
import type { StreamUrl, SubtitleTrack } from '../types'
import {
  getPlayableHlsQualities, pickDefaultStream,
  pickPreferredHlsLevel, pickProgressiveFallback, pickAudioStream, pickStartStream, pickSubtitle,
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
  const { data: stream, isLoading, isError, error: streamError, refetch, dataUpdatedAt } = useStream(contentUrl)
  // Bumped to rebuild the player from freshly fetched links (see reloadStream)
  const [reloadNonce, setReloadNonce] = useState(0)
  const { data: comments } = useComments(contentUrl)
  const { data: history } = useHistory()
  const { data: watchlist } = useWatchlist()
  const { data: subscriptions } = useSubscriptions()

  // ─── Mutations ────────────────────────────────────────────
  const addToWatchlist = useAddToWatchlist()
  const removeFromWatchlist = useRemoveFromWatchlist()
  const subscribe = useSubscribe()
  const unsubscribe = useUnsubscribe()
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
    hideMembersOnly,
  } = useAppStore()

  // ─── Local UI state ───────────────────────────────────────
  const videoRef = useRef<HTMLVideoElement>(null)
  const playerShellRef = useRef<HTMLDivElement>(null)
  const [playerFullscreen, setPlayerFullscreen] = useAnimatedFullscreen(playerShellRef)
  const trackRef = useRef<HTMLTrackElement>(null)
  const hlsRef = useRef<Hls | null>(null)
  const pendingPlaybackPositionRef = useRef<number | null>(null)
  useRotateFullscreen(videoRef, playerShellRef, playerFullscreen, setPlayerFullscreen)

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
  // While this video plays on another device there is no <video> here. The effects that attach to the element
  // (HLS, subtitles, Up next, device reporting) are keyed on videoElementKey, so the key changes when the
  // element appears ("Play here instead") and they run again. The same goes for a video that is still loading:
  // without '#loading' the second HLS video in a row had the same key before and after its element appeared.
  const remoteActive = useConnectStore(selectRemoteActive)
  const pendingLoadId = useConnectStore(s => s.pendingLoad?.videoId)
  const [remoteFor, setRemoteFor] = useState<string | null>(null)
  const showRemote = Boolean(remoteActive && remoteFor === contentKey && pendingLoadId !== contentKey)
  const videoElementKey = `${useHls ? `hls-${contentKey}` : effectivePlaybackUrl}#${reloadNonce}${showRemote ? '#remote' : ''}${stream ? '' : '#loading'}`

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
  const connectEnabled = useConnectStore(s => s.enabled)
  const [showDevicePicker, setShowDevicePicker] = useState(false)
  // Play all on a YouTube playlist: /watch/:id?list=&index= (Watch page only; the shared queue is not used)
  const listId = searchParams.get('list')
  const listIndex = Number(searchParams.get('index') ?? 0) || 0
  // A queued video played in the middle of the playlist: the playlist carries on after it
  const listResume = searchParams.get('resume') === '1'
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
      connectApi.command({
        type: 'load', video: connectVideo, play: true,
        // Play all handed to the other device: it carries on with the playlist
        ...(listId ? { playlist: { id: listId, index: listIndex, resume: listResume } } : {}),
      }, remote.id).catch(() => setRemoteFor(null))
    }
  }, [connectVideo, contentKey, listId, listIndex, listResume])
  useEffect(() => () => useConnectStore.getState().setNeedsTapForSound(false), [contentKey])

  // ─── Up next (queue, then autoplay) and chapters ──────────
  const navigate = useNavigate()
  const { data: queue = [] } = useQueue()
  const queueActions = useQueueActions()
  const autoplay = useAppStore(s => s.autoplay)
  const [upNext, setUpNext] = useState<UpNext | null>(null)
  // Videos hidden from suggestions: not in Related, never autoplayed
  const { ids: hiddenIds, ready: hiddenReady } = useHiddenIds()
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
    navigate(upNext.playlistIndex != null && listId
      ? playlistWatchPath(upNext.video, listId, upNext.playlistIndex)
      // A queued video in the middle of a playlist: remember where the playlist was, so it carries on afterwards
      : listId && upNext.fromQueue
        ? playlistWatchPath(upNext.video, listId, playlistPosition(loadContext(listId), contentKey, listIndex, listResume), true)
        : watchPath({ id: upNext.video.videoId, url: upNext.video.url || undefined }))
  }, [upNext, navigate, queueActions.remove, listId, contentKey, listIndex, listResume])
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

  // Resume position, saving progress and adding to History: see hooks/useWatchProgress
  const progressInfo = stream && contentKey
    ? {
        key: contentKey, title: stream.title, uploader: stream.uploader, thumbnailUrl: stream.thumbnailUrl,
        duration: stream.duration, service: stream.service,
        url: contentUrl && contentUrl.startsWith('http') ? contentUrl : undefined,
      }
    : null
  const { onTimeUpdate: handleTimeUpdate } = useWatchProgress(videoRef, progressInfo, {
    pendingPositionRef: pendingPlaybackPositionRef,
    elementKey: videoElementKey,
    sourceKey: playbackUrl,
    startAt: startSecondsParam(searchParams.get('t')),
  })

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
  if (isLoading && playerFullscreen) {
    // Same element tree as the player below, so the fullscreen element survives the
    // switch to the next video (a different tree would drop us out of fullscreen)
    return (
      <div className="flex flex-col lg:flex-row gap-6 p-6 max-w-screen-2xl mx-auto">
        <div className="flex-1 min-w-0">
          <div ref={playerShellRef} className="fixed inset-0 z-[100] flex items-center justify-center bg-black">
            <div className="relative h-full w-full bg-black">
              <LoadingSpinner text="Loading video..." />
            </div>
          </div>
        </div>
      </div>
    )
  }
  if (isLoading) return <LoadingSpinner text="Loading video..." />
  if (isError || !stream) {
    const reason = videoUnavailableReason(streamError)
    return <ErrorMessage message={reason ?? 'Could not load video.'} onRetry={reason ? undefined : refetch} />
  }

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
              live={stream.isLive}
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
            {/* Channel: picture, name, subscribers and Subscribe, like YouTube */}
            <ChannelHeader
              name={stream.uploader}
              url={stream.uploaderUrl}
              avatarUrl={stream.uploaderAvatarUrl}
              subscriberCount={stream.uploaderSubscriberCount}
              verified={stream.uploaderVerified}
            >
              <button
                onClick={handleSubscribeToggle}
                className={sub ? 'btn-secondary' : 'btn-primary'}
              >
                {sub
                  ? <><BellOff size={14} className="inline mr-1" />Subscribed</>
                  : <><Bell size={14} className="inline mr-1" />Subscribe</>
                }
              </button>
            </ChannelHeader>

            {/* Action buttons */}
            <div className="flex items-center gap-2 flex-wrap">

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

              {/* Save on this device, to watch with no connection */}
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
        {playlistCtx && <PlaylistPanel ctx={playlistCtx} position={playlistPos} />}
        <h3 className="text-sm font-semibold text-neutral-400 mb-3 uppercase tracking-wide">
          {queue.length > 0 ? 'Related' : 'Up Next'}
        </h3>
        <div className="space-y-3">
          {hiddenReady && withoutHidden(stream.relatedVideos.filter(video => isVisible(video, { hideShorts, hideMembersOnly })), hiddenIds).map(video => (
            <VideoCard key={video.id} video={video} suggestion />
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
