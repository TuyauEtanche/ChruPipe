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

import { viewerPlay, viewerSeek } from '../../../utils/viewerIntent'
import { isVisible } from '../../../utils/visibleVideos'
import { useParams, useSearchParams } from 'react-router-dom'
import { useEffect, useRef, useState, useMemo } from 'react'
import {
  useStream, useComments,
  useSubscribe, useSubscriptions, useUnsubscribe,
  useAddToWatchlist, useWatchlist,
  useRemoveFromWatchlist,
} from '../../../hooks'
import { useSponsorBlock } from './useSponsorBlock'
import VideoCard from '../../../components/video/VideoCard'
import { useHiddenIds, withoutHidden } from '../../../videoMenu/hiddenVideos'
import SponsorBlockTrack, { sponsorMarks } from './SponsorBlockTrack'
import PlayerControls from '../../../player/video/PlayerControls'
import { SaveVideoButton } from '../../../offline/SaveButtons'
import { useAuth } from '../../../components/auth/AuthGate'
import { videoUnavailableReason } from '../../../api/client'
import { useWatchProgress } from '../../../hooks/useWatchProgress'
import { isFloating, usePictureInPicture } from '../../../player/video/usePictureInPicture'
import { useRotateFullscreen } from '../../../player/video/useRotateFullscreen'
import { useAnimatedFullscreen } from '../../../player/video/useAnimatedFullscreen'
import { startSecondsParam } from '../../podcast/podcast'
import { useConnectStore } from '../../../connect/useConnectStore'
import RemotePlayerCard from '../../../connect/RemotePlayerCard'
import DevicePicker from '../../../connect/DevicePicker'
import { devicesPlaying } from '../../../connect/twoDevices'
import PausedElsewhere from './PausedElsewhere'
import TapForSound from '../../../connect/TapForSound'
import UpNextOverlay from './UpNextOverlay'
import QueuePanel from '../queue/QueuePanel'
import { useRemoteNext } from '../queue/queue'
import ChapterList from './ChapterList'
import PlaylistPanel from '../playlist/PlaylistPanel'
import type { ConnectVideo } from '../../../connect/types'
import { LoadingSpinner, ErrorMessage } from '../../../components/common'
import AddToPlaylistModal from './AddToPlaylistModal'
import { useAppStore } from '../../../store/useAppStore'
import ChannelHeader from './ChannelHeader'
import {
  ThumbsUp, BookmarkPlus, BookmarkCheck,
  Bell, BellOff, ListVideo, PictureInPicture2,
  Headphones, SkipForward, MonitorSpeaker,
} from 'lucide-react'
import { useVideoLockScreen } from './useVideoLockScreen'
import { useWatchSource } from './useWatchSource'
import { useSubtitles } from './useSubtitles'
import { useRemotePlayback, useRemoteTarget } from './useRemotePlayback'
import { useUpNext } from './useUpNext'
import { useLockedSound } from './useLockedSound'
import { isSafariEngine } from './lockedSound'
import { useNextWhileLocked, type NextRecord } from './useNextWhileLocked'
import { contentUrlOf } from '../../../utils/playback'
import { usePartyPage } from '../../../party/usePartyPage'
import CannotWatchTogether from '../../../party/CannotWatchTogether'
import { usePartyPlayer } from '../../../party/usePartyPlayer'
import WatchTogether from '../../../party/WatchTogether'
import PartyLine from '../../../party/PartyLine'

/** One object, so that SponsorBlock doesn't start over at every render */
const NO_SEGMENTS: never[] = []

export default function Watch() {
  const { id } = useParams<{ id: string }>()
  const [searchParams] = useSearchParams()
  // Support both /watch/:id (YouTube) and /watch?url= (any service)
  const contentUrl = searchParams.get('url') ?? (id ? contentUrlOf(id) : '')
  const youtubeVideoId =
    id ??
    contentUrl.match(/[?&]v=([^&]+)/)?.[1] ??
    ''

  // ─── Data fetching ────────────────────────────────────────
  const { data: fetched, isLoading: fetching, isError, error: streamError, refetch, dataUpdatedAt } = useStream(contentUrl)
  // Where a video plays depends on the other devices. Opened by its address, it can arrive before their list: until
  // then the page counts as still loading, and nothing below sees the video (#162)
  const devicesKnown = useConnectStore(s => s.devicesKnown)
  const stream = devicesKnown ? fetched : undefined
  const isLoading = fetching || !devicesKnown
  const { data: comments } = useComments(contentUrl)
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
    subtitlesEnabled, setSubtitlesEnabled,
    sponsorBlockEnabled,
    hideShorts,
    hideMembersOnly,
  } = useAppStore()

  // ─── Local UI state ───────────────────────────────────────
  const videoRef = useRef<HTMLVideoElement>(null)
  const playerShellRef = useRef<HTMLDivElement>(null)
  const [playerFullscreen, setPlayerFullscreen] = useAnimatedFullscreen(playerShellRef)
  useRotateFullscreen(videoRef, playerShellRef, playerFullscreen, setPlayerFullscreen)

  const [showComments, setShowComments] = useState(false)
  const [showPlaylistModal, setShowPlaylistModal] = useState(false)
  const [skippedCount, setSkippedCount] = useState(0) // how many segments skipped this session

  // ─── SponsorBlock ─────────────────────────────────────────
  const isYoutube = stream?.service === 'youtube'
  const { segments } = useSponsorBlock(
    isYoutube ? youtubeVideoId : '',
  )

  const contentKey = stream?.id ?? id ?? contentUrl
  // Play all on a YouTube playlist: /watch/:id?list=&index= (Watch page only; the shared queue is not used)
  const listId = searchParams.get('list')
  const listIndex = Number(searchParams.get('index') ?? 0) || 0
  // A queued video played in the middle of the playlist: the playlist carries on after it
  const listResume = searchParams.get('resume') === '1'

  // ─── Playing on other devices: which one ──────────────────
  const playerPausedRef = useRef<() => boolean>(() => true)
  const remoteTarget = useRemoteTarget({ contentKey, refetch, playerPaused: () => playerPausedRef.current() })
  const remoteNext = useRemoteNext()
  const { remoteActive, reloadNonce } = remoteTarget
  // In a watch party it plays here whatever other devices do, and starts when the party does (#323)
  const { partyId, inParty, party, isHost, cannot, stay } = usePartyPage(contentKey, stream)
  const showRemote = !inParty && remoteTarget.showRemote
  const movedAway = !inParty && remoteTarget.movedAway
  const heldPaused = inParty || remoteTarget.heldPaused

  const keepPlayingLocked = useAppStore(s => s.keepPlayingLocked)
  const [safari] = useState(isSafariEngine)
  // The sound-only element may lead instead of the <video>, and does for the next video while locked (#245)
  const soundLeadsRef = useRef(false)
  const placedKeyRef = useRef<string | null>(null)
  const stayPausedRef = useRef(false)
  const nextRecordRef = useRef<NextRecord | null>(null)

  const dataUpdatedAtRef = useRef(dataUpdatedAt)
  dataUpdatedAtRef.current = dataUpdatedAt

  // ─── Source and quality ───────────────────────────────────
  const {
    selectedStream, isYoutubeHls, playbackUrl, effectivePlaybackUrl, videoElementKey,
    hlsQualities, selectedHlsQuality, chooseHlsQuality, chooseStream,
    hlsFallbackNotice, mediaError, findingSound, backgroundAudioMode, pendingPlaybackPositionRef,
    handleError, handleVolumeChange, handleRateChange, handleBackgroundAudio,
    soundLanguages, stopLoad, startLoad,
  } = useWatchSource({ videoRef, stream, contentKey, reloadNonce, showRemote, movedAway, heldPaused, leadingRef: soundLeadsRef, stayPausedRef, sharedSpeed: inParty })

  // While the phone is locked a sound-only element may lead instead of the <video> (#245). What follows playback
  // (progress, the lock screen, other devices, Up next, SponsorBlock) takes the leader; the picture's own controls
  // stay on videoRef.
  const soundAllowed = safari && !showRemote && !movedAway && (backgroundAudioMode || keepPlayingLocked)
  const { leaderRef, soundLeads, startNext, mutedByViewer, soundWaits } = useLockedSound({
    videoRef, videoElementKey, stream, elsewhere: showRemote || movedAway,
    audioOnly: backgroundAudioMode, languages: soundLanguages, stopLoad, startLoad,
    allowed: soundAllowed, contentKey, leadingRef: soundLeadsRef, placedKeyRef, stayPausedRef,
    pendingPositionRef: pendingPlaybackPositionRef,
  })
  const leaderKey = soundLeads ? `${videoElementKey}#sound` : videoElementKey
  playerPausedRef.current = () => leaderRef.current?.paused !== false

  useVideoLockScreen({ leaderRef, leaderKey, soundLeads, stream, elsewhere: showRemote || movedAway })

  const { selectedSubtitle, trackRef } = useSubtitles({ videoRef, stream, videoElementKey })

  // ─── Device playback (Spotify-style) ──────────────────────
  const connectVideo = useMemo<ConnectVideo | null>(() => stream ? {
    videoId: contentKey,
    url: stream.service === 'youtube' ? '' : contentUrl,
    title: stream.title,
    uploader: stream.uploader,
    thumbnailUrl: stream.thumbnailUrl,
    duration: stream.duration,
  } : null, [stream, contentKey, contentUrl])
  const isRestoredRef = useRef<() => boolean>(() => false)
  const startAt = startSecondsParam(searchParams.get('t'))
  /** Where the video is or will start, or null while History hasn't said */
  const place = () => {
    const sent = useConnectStore.getState().pendingLoad
    if (sent?.videoId === contentKey && sent.position != null) return sent.position
    if (!isRestoredRef.current()) return startAt
    const leader = leaderRef.current
    if (!leader || leader.readyState < HTMLMediaElement.HAVE_METADATA) {
      if (pendingPlaybackPositionRef.current !== null) return pendingPlaybackPositionRef.current
    }
    return leader ? leader.currentTime : null
  }
  const putAt = (position: number) => {
    const leader = leaderRef.current
    placedKeyRef.current = isRestoredRef.current() ? null : contentKey
    if (leader && leader.readyState >= HTMLMediaElement.HAVE_METADATA) leader.currentTime = position
    else pendingPlaybackPositionRef.current = position
  }
  const { applyPendingLoad, connectEnabled } = useRemotePlayback({
    videoRef: leaderRef,
    videoElementKey: leaderKey,
    soundLeads,
    video: connectVideo,
    captions: stream && stream.subtitles.length > 0 ? { on: subtitlesEnabled, set: setSubtitlesEnabled } : null,
    streamAgeMs: () => Date.now() - dataUpdatedAtRef.current,
    contentKey, listId, listIndex, listResume,
    target: { ...remoteTarget, showRemote, movedAway }, place, putAt, partyId,
  })
  const [showDevicePicker, setShowDevicePicker] = useState(false)
  const myDeviceId = useConnectStore(s => s.deviceId)
  const playingCount = useConnectStore(devicesPlaying)
  const remoteCard = Boolean(remoteActive && (showRemote || movedAway))

  // ─── Up next (queue, then autoplay) and chapters ──────────
  // Videos hidden from suggestions: not in Related, never autoplayed
  const { ids: hiddenIds, ready: hiddenReady } = useHiddenIds()
  const { upNext, playUpNext, cancelUpNext, pickNext, openNext, skipping, skipped, queue, playlistCtx, playlistPos, playheadSecond } = useUpNext({
    videoRef: leaderRef, videoElementKey: leaderKey, stream, contentKey, listId, listIndex, listResume, hiddenIds,
    // Not while the page shows the party's own video: a refused refresh there moves nobody. Between two, the host
    // passes over an unavailable suggestion as usual
    unavailable: (!inParty || (isHost && !party)) && !stream && videoUnavailableReason(streamError) !== null,
    off: inParty && !isHost,
  })

  const { away, asking, back } = usePartyPlayer({ leaderRef, leaderKey, party, safari, cannotPlay: isError })
  // The party says where the video is, not History
  useEffect(() => {
    if (inParty && !isRestoredRef.current()) placedKeyRef.current = contentKey
  }, [inParty, contentKey])

  // Resume position, saving progress and adding to History: see hooks/useWatchProgress
  const progressInfo = stream && contentKey
    ? {
        key: contentKey, title: stream.title, uploader: stream.uploader, thumbnailUrl: stream.thumbnailUrl,
        duration: stream.duration, service: stream.service,
        url: contentUrl && contentUrl.startsWith('http') ? contentUrl : undefined,
      }
    : null
  const { onTimeUpdate: handleTimeUpdate, saveProgress, isRestored } = useWatchProgress(leaderRef, progressInfo, {
    pendingPositionRef: pendingPlaybackPositionRef,
    elementKey: leaderKey,
    sourceKey: playbackUrl,
    startAt,
    placedKeyRef,
  })
  isRestoredRef.current = isRestored
  useNextWhileLocked({
    videoRef, leaderRef, leaderKey, videoElementKey, leadingRef: soundLeadsRef, recordRef: nextRecordRef,
    allowed: soundAllowed && (!inParty || isHost), audioOnly: backgroundAudioMode, languages: soundLanguages,
    stream, contentUrl, upNext, pickNext, openNext, startNext, saveProgress, mutedByViewer, soundWaits,
    pendingPositionRef: pendingPlaybackPositionRef,
  })
  // The <video> saves through its own onTimeUpdate; the sound isn't part of this page's elements
  useEffect(() => {
    const sound = leaderRef.current
    if (!soundLeads || !sound) return
    sound.addEventListener('timeupdate', handleTimeUpdate)
    return () => sound.removeEventListener('timeupdate', handleTimeUpdate)
  }, [soundLeads, leaderRef, handleTimeUpdate])

  const pip = usePictureInPicture(videoRef, videoElementKey ?? '')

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
  const shellClass = playerFullscreen ? 'fixed inset-0 z-[100] flex items-center justify-center bg-black' : 'relative'
  const boxClass = playerFullscreen
    ? 'relative h-full w-full bg-black'
    // The remote card is taller than a 16:9 box on a phone, so the box may not get lower than the card
    : `aspect-video bg-black rounded-xl overflow-hidden relative${remoteActive && (showRemote || movedAway) ? ' w-full min-h-80' : ''}`
  if (!contentUrl) {
    return <ErrorMessage message="No video URL provided." />
  }
  if ((isLoading || skipping) && (playerFullscreen || videoRef.current)) {
    // Same element tree as the player below, so the fullscreen element and the <video> survive the switch to the
    // next video. A different tree would drop us out of fullscreen, and iPhone doesn't let a new <video> start by
    // itself (#241).
    return (
      <div className="flex flex-col lg:flex-row gap-6 p-6 max-w-screen-2xl mx-auto">
        <div className="flex-1 min-w-0">
          <div ref={playerShellRef} className={shellClass}>
            <div className={boxClass}>
              <video ref={videoRef} key={reloadNonce} autoPlay={!heldPaused} playsInline className="absolute inset-0 w-full h-full" />
              <LoadingSpinner text="Loading video..." />
            </div>
          </div>
        </div>
      </div>
    )
  }
  if (isLoading || skipping) return <LoadingSpinner text="Loading video..." />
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
          className={shellClass}
        >
        <div className={boxClass}>
          {showRemote && remoteActive ? (
            // Placed against the box, not sized with h-full: Safari takes that from the 16:9 height, under min-h-80 (#312)
            <div className="absolute inset-0">
              <RemotePlayerCard device={remoteActive} next={remoteNext} onPickDevice={() => setShowDevicePicker(true)} />
            </div>
          ) : effectivePlaybackUrl || findingSound ? (
            <video
              ref={videoRef}
              key={reloadNonce}
              autoPlay={!heldPaused}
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
              onError={handleError}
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

          {/* Over the <video>, not in its place: the next one has to play on the same element (#241) */}
          {findingSound && !showRemote && (
            <div className="absolute inset-0"><LoadingSpinner text="Loading audio..." /></div>
          )}

          {movedAway && remoteActive && (
            <div className="absolute inset-0">
              <RemotePlayerCard device={remoteActive} next={remoteNext} onPickDevice={() => setShowDevicePicker(true)} />
            </div>
          )}

          {effectivePlaybackUrl && !showRemote && !movedAway && <TapForSound videoRef={videoRef} />}
          {upNext && !showRemote && !movedAway && !soundLeads && (
            <UpNextOverlay next={upNext} onPlay={playUpNext} onCancel={cancelUpNext} 
              // A floating picture is still watched: it goes on to the next one
              waitWhileHidden={() => safari && !(videoRef.current && isFloating(videoRef.current))} />
          )}
          {effectivePlaybackUrl && !showRemote && !movedAway && (
            <PlayerControls
              videoRef={videoRef}
              videoKey={videoElementKey ?? ''}
              shellRef={playerShellRef}
              fullscreen={playerFullscreen}
              onFullscreenChange={setPlayerFullscreen}
              segments={sponsorBlockEnabled && isYoutube ? sponsorMarks(segments) : []}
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

        {sponsorBlockEnabled && isYoutube && !showRemote && !movedAway && (
          <SponsorBlockTrack
            videoRef={leaderRef}
            videoKey={leaderKey}
            // In a party only the host skips, and that moves everyone
            segments={inParty && !isHost ? NO_SEGMENTS : segments}
            onSkip={() => setSkippedCount(c => c + 1)}
          />
        )}
        </div>

        {skipped && (
          <div role="status" className="mt-2 text-xs text-amber-400">
            Skipped a video that isn't available.
          </div>
        )}

        {hlsFallbackNotice && (
          <div role="status" className="mt-2 text-xs text-amber-400">
            {hlsFallbackNotice === 'progressive' ? 'Adaptive playback is unavailable. Using a progressive stream.' : (
              <>
                The picture can't be played right now. Only the sound is playing.{' '}
                <button
                  type="button"
                  className="underline"
                  onClick={() => {
                    const video = videoRef.current
                    void remoteTarget.reloadStream(video?.currentTime ?? 0, !video?.paused)
                  }}
                >
                  Try again
                </button>
              </>
            )}
          </div>
        )}

        {cannot && <CannotWatchTogether onStay={stay} />}
        {party && <PartyLine party={party} away={away} asking={asking} onBack={back} />}

        {!remoteCard && !party && <PausedElsewhere contentKey={contentKey} playerRef={leaderRef} />}

        {/* ── Player toolbar ─────────────────────────────── */}
        <div className="mt-3 flex items-center gap-2 flex-wrap">

          {/* Picture-in-Picture */}
          {pip.supported && (
            <button
              onClick={() => void pip.toggle()}
              title="Picture in Picture"
              className={`p-2 rounded-lg transition-colors text-sm flex items-center gap-1.5
                ${pip.active ? 'bg-red-600 text-white' : 'bg-neutral-800 text-neutral-300 hover:bg-neutral-700'}`}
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
              className={`p-2 rounded-lg transition-colors text-sm flex items-center gap-1.5 bg-neutral-800 hover:bg-neutral-700
                ${playingCount > 1 ? 'text-red-400' : 'text-neutral-300'}`}
            >
              <MonitorSpeaker size={15} />
              {playingCount > 1
                ? <span>{playingCount} devices playing</span>
                : <span className="hidden sm:inline">Devices</span>}
            </button>
          )}
          {/* With a player here, picking a device moves this page's video, not whichever device is active */}
          {showDevicePicker && <DevicePicker from={remoteCard ? undefined : myDeviceId} onClose={() => setShowDevicePicker(false)} />}
          <button
            onClick={handleBackgroundAudio}
            title="Background audio only"
            className={`p-2 rounded-lg transition-colors text-sm flex items-center gap-1.5
              ${backgroundAudioMode ? 'bg-red-600 text-white' : 'bg-neutral-800 text-neutral-300 hover:bg-neutral-700'}`}
          >
            <Headphones size={15} />
            <span className="hidden sm:inline">{backgroundAudioMode ? 'Audio' : 'Audio only'}</span>
          </button>



          {stream.service === 'youtube' && !stream.isLive && (party || (!inParty && !showRemote && !movedAway)) && (
            <WatchTogether
              party={party}
              item={{ kind: 'youtube', id: contentKey, title: stream.title, duration: stream.duration }}
              position={() => leaderRef.current?.currentTime ?? 0}
            />
          )}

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
              onClick={() => chooseHlsQuality('auto')}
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
                onClick={() => chooseHlsQuality({ height, levelIndex })}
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
                  onClick={() => chooseStream(s)}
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
              if (video) { viewerSeek(video, seconds); viewerPlay(video) }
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
