/**
 * Full-screen Now Playing: big cover, seek bar and controls. The queue is a sheet (QueueSheet).
 */
import { isPublisherAudio, youtubeIdOf } from './playbackKind'
import { PublisherBadge, DownloadButton } from './PlayerButtons'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ChevronDown, Heart, MoreHorizontal, Tv } from 'lucide-react'
import clsx from 'clsx'
import { thumbnailUrl } from '../utils/playback'
import { seek, setNowPlayingOpen, setConnectOpen } from './player'
import { skipMarks, skipSummary } from './skipRules'
import { formatTrackTime } from './queue'
import { selectCurrentTrack, useMusicStore } from './useMusicStore'
import QueueSheet from './QueueSheet'
import SpeedSheet from './SpeedSheet'
import SleepSheet from './SleepSheet'
import PlayerMenu from './PlayerMenu'
import PodcastMainRow from './PodcastMainRow'
import SongMainRow from './SongMainRow'
import PlayerBottomRow from './PlayerBottomRow'
import TwoDevicesBar from '../connect/TwoDevicesBar'
import { sheetOpen } from '../components/ui/BottomSheet'
import { menuOpen } from './menuOpen'
import { useModeStore } from '../mode/appMode'
import { useIsLiked, useToggleLike } from '../features/music/library'
import { likeWithMessage } from './likeWithMessage'
import SnackbarView from '../components/ui/SnackbarView'
import { ownerPath } from './ownerPath'
import { useTrackDownload } from './useTrackDownload'
import EpisodeVideo from './EpisodeVideo'
import CoverTint from './CoverTint'
import PlayingFromTitle from './PlayingFromTitle'
import { shownFrom } from './playingFrom'
import PlayerCards from './PlayerCards'
import { useMediaQuery } from '../hooks/useMediaQuery'
import type { MusicTrack } from '../types'

function EpisodeDownloadButton({ track }: { track: MusicTrack }) {
  const { canDownload, download, start, remove } = useTrackDownload(track)
  if (!canDownload) return null
  return <DownloadButton title={track.title} download={download} onDownload={start} onRemove={remove} className="p-3" />
}

export default function NowPlaying() {
  const musicMode = useModeStore(s => s.mode) === 'music'
  const wide = useMediaQuery('(min-width: 768px)')
  const open = useMusicStore(s => s.nowPlayingOpen)
  const track = useMusicStore(selectCurrentTrack)
  const position = useMusicStore(s => s.position)
  const duration = useMusicStore(s => s.duration)
  const error = useMusicStore(s => s.error)
  const needsTap = useMusicStore(s => s.needsTap)
  const videoOn = useMusicStore(s => s.episodeVideo)
  const skips = useMusicStore(s => s.skips)
  const playingFrom = useMusicStore(s => s.playingFrom)
  // One sheet at a time (the sleep timer also opens over the queue, from inside it)
  const [sheet, setSheet] = useState<'queue' | 'speed' | 'sleep' | null>(null)
  // The ⋯ menu acts on the episode it was opened for, and closes if another one takes its place
  const [menuFor, setMenuFor] = useState<MusicTrack | null>(null)
  // While dragging the seek bar, show where it will go
  const [scrub, setScrub] = useState<number | null>(null)
  const navigate = useNavigate()
  const liked = useIsLiked(track?.id)
  const toggleLike = useToggleLike()

  // Back to the top for another track (opening the player mounts the area afresh)
  const scroller = useRef<HTMLDivElement>(null)
  useEffect(() => { if (scroller.current) scroller.current.scrollTop = 0 }, [track?.id])
  const openQueue = useCallback(() => setSheet('queue'), [])

  // Close with Escape; stop the page behind from scrolling
  useEffect(() => {
    if (!open) return
    // Not with a track's ⋮ menu open in one of the cards
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !sheetOpen() && !menuOpen()) setNowPlayingOpen(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  useEffect(() => {
    if (open && !track) setNowPlayingOpen(false)
  }, [open, track])

  // Leaving the player (e.g. "Go to artist" in the queue) closes its sheets with it
  useEffect(() => {
    if (!open) { setSheet(null); setMenuFor(null) }
  }, [open])
  useEffect(() => { setMenuFor(null) }, [track?.id])
  // The speed sheet is for episodes: close it for good when a song takes their place
  useEffect(() => {
    if (track?.kind !== 'podcast') setSheet(s => (s === 'speed' ? null : s))
  }, [track?.kind])

  if (!open || !track) return null

  const total = duration > 0 ? duration : track.duration
  const shownPosition = scrub ?? position
  // Episodes: no like, playlist or radio (those are for songs); speed, skip and sleep instead
  const episode = track.kind === 'podcast'
  const videoId = youtubeIdOf(track)
  // Marks and total are for episodes; a song's skips only get the message
  const marks = episode && skips ? skipMarks(skips, total) : undefined
  const summary = episode && skips ? skipSummary(skips, total) : null

  return (
    <div
      // Computers on the Music side use their own full-screen view (desktop/FullScreenPlayer)
      className={`player-dark fixed inset-0 z-50 flex flex-col bg-gradient-to-b from-neutral-800 to-neutral-950 text-primary ${musicMode ? 'md:hidden' : ''}
                 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]`}
      role="dialog"
      aria-label="Now playing"
      data-testid="now-playing"
    >
      <CoverTint src={thumbnailUrl(track.thumbnailUrl)} />
      <div className="flex items-center justify-between px-4 py-3">
        <button type="button" onClick={() => setNowPlayingOpen(false)} aria-label="Close the player"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full hover:bg-white/10">
          <ChevronDown size={26} />
        </button>
        <PlayingFromTitle from={shownFrom(playingFrom, track)}
          onOpen={to => { setNowPlayingOpen(false); navigate(to) }} />
        <button type="button" onClick={() => setMenuFor(track)} aria-label="More options" aria-haspopup="dialog"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full hover:bg-white/10">
          <MoreHorizontal size={26} />
        </button>
      </div>

      <div ref={scroller} data-testid="player-scroll" className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain">
      {/* The first screen: a little short of the area, so the first card's top shows. With no card, all of it. */}
      <div className="mx-auto flex h-[calc(100%-1.5rem)] w-full max-w-md flex-col px-6 [&:has(+[data-cards]:empty)]:h-full">
        <div className="flex min-h-0 flex-1 items-center justify-center py-3">
          {episode && videoOn && videoId ? <EpisodeVideo key={track.id} videoId={videoId} className="max-h-full" /> : (
            <img
              src={thumbnailUrl(track.thumbnailUrl)}
              alt=""
              className="aspect-square w-full max-h-full max-w-[min(100%,24rem)] rounded-xl object-cover bg-neutral-800 shadow-2xl"
            />
          )}
        </div>
        {episode && videoId && (
          <button type="button" onClick={() => useMusicStore.setState({ episodeVideo: !videoOn })} aria-pressed={videoOn}
            className="mb-3 flex min-h-11 shrink-0 items-center gap-2 self-center rounded-full bg-neutral-700/60 px-5 text-sm font-medium hover:bg-neutral-700">
            <Tv size={16} aria-hidden />{videoOn ? 'Back to the cover' : 'Watch video'}
          </button>
        )}

        <div className="shrink-0 pb-4">
          <div className="flex items-end justify-between gap-3">
            <div className="min-w-0">
              <h2 className={clsx('text-xl font-bold', episode ? 'line-clamp-2' : 'truncate')}>{track.title}</h2>
              <button type="button"
                onClick={() => { setNowPlayingOpen(false); navigate(ownerPath(track)) }}
                // The padding makes it 44px to the touch without moving anything
                className="relative -mb-2 -mt-4 block max-w-full truncate pb-2 pt-4 text-left text-sm text-neutral-400 hover:text-primary hover:underline">
                {track.artist}
              </button>
              {isPublisherAudio(track) && (
                <div className="mt-1">
                  <PublisherBadge />
                  <p className="mt-1 text-xs text-neutral-400">Not on YouTube. Plays the publisher's audio; ads aren't skipped.</p>
                </div>
              )}
            </div>
            {episode && <EpisodeDownloadButton track={track} />}
            {!episode && (
              <button type="button" onClick={() => { void likeWithMessage(toggleLike.mutateAsync, track, !liked) }}
                aria-label={liked ? 'Remove from liked songs' : 'Like'} aria-pressed={liked} title={liked ? 'Liked' : 'Like'}
                className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-neutral-300 hover:bg-white/10">
                <Heart size={26} className={clsx(liked && 'text-red-500')} fill={liked ? 'currentColor' : 'none'} />
              </button>
            )}
          </div>

          {(error || needsTap) && (
            <p className={clsx('mt-2 text-xs', error ? 'text-amber-400' : 'text-neutral-300')}>
              {error ?? 'Tap play to start the sound'}
            </p>
          )}

          <div className="mt-4">
            <input
              type="range"
              min={0}
              max={Math.max(total, 1)}
              step={1}
              value={Math.min(shownPosition, Math.max(total, 1))}
              onChange={e => setScrub(Number(e.target.value))}
              onPointerUp={() => { if (scrub != null) { seek(scrub); setScrub(null) } }}
              // A vertical move turns the touch into a scroll of the page: the drag is off
              onPointerCancel={() => setScrub(null)}
              onKeyUp={() => { if (scrub != null) { seek(scrub); setScrub(null) } }}
              onBlur={() => { if (scrub != null) { seek(scrub); setScrub(null) } }}
              aria-label="Seek"
              // 44px to the touch; the bar looks and sits as before
              className="music-seek relative -my-3 block !h-11 w-full"
              style={{ ['--progress' as string]: `${total > 0 ? (shownPosition / total) * 100 : 0}%`, ['--marks' as string]: marks }}
            />
            <div className="mt-1 flex justify-between text-xs tabular-nums text-neutral-400">
              <span>{formatTrackTime(shownPosition)}</span>
              {summary && <span className="min-w-0 truncate px-2 text-amber-400">{summary}</span>}
              <span>{formatTrackTime(total)}</span>
            </div>
          </div>

          <div className="mt-3">
            {episode
              ? <PodcastMainRow onSpeed={() => setSheet('speed')} onSleep={() => setSheet('sleep')} />
              : <SongMainRow />}
          </div>
          <div className="mt-3">
            <PlayerBottomRow episode={episode} onQueue={() => setSheet('queue')} />
            {/* The app's own place for this bar is under this screen */}
            {!(musicMode && wide) && <TwoDevicesBar onChange={() => setConnectOpen(true)} className="mt-2" />}
          </div>
        </div>
      </div>
      <div data-cards className="mx-auto w-full max-w-md space-y-3 px-6 pb-6 empty:hidden">
        {/* Not while hidden behind the computer's own view: the cards would look things up for nobody */}
        {!(musicMode && wide) && <PlayerCards key={track.id} track={track} onOpenQueue={openQueue} />}
      </div>
      </div>
      {/* Messages show over the bottom of the screen: the app's own place for them is under this player */}
      <SnackbarView className="bottom-[calc(env(safe-area-inset-bottom)+0.5rem)] z-10" />
      {sheet === 'queue' && <QueueSheet onClose={() => setSheet(null)} />}
      {sheet === 'speed' && episode && <SpeedSheet onClose={() => setSheet(null)} />}
      {sheet === 'sleep' && <SleepSheet episode={episode} onClose={() => setSheet(null)} />}
      {menuFor && menuFor.id === track.id && (
        <PlayerMenu track={menuFor} onClose={() => setMenuFor(null)} onSleep={() => setSheet('sleep')} />
      )}
    </div>
  )
}
