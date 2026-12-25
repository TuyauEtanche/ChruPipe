/**
 * Computers, ChruPipe Music: the full-screen view (the player bar's full
 * screen button). A big cover over a tinted background, the artist and
 * what's next underneath, on a solid background that hides the whole
 * page (top bar and panels too); only the player bar stays, at the bottom. The browser
 * also goes full screen when it allows it; Escape or the button leaves.
 */
import { youtubeIdOf } from '../playbackKind'
import { useEffect } from 'react'
import { Minimize2 } from 'lucide-react'
import { thumbnailUrl } from '../../utils/playback'
import { setNowPlayingOpen } from '../player'
import { selectCurrentTrack, useMusicStore } from '../useMusicStore'
import { ArtistCard, NextInQueueCard } from './SidePanel'
import EpisodeVideo from '../../features/podcast/EpisodeVideo'
import { WatchButton } from '../../features/podcast/PodcastParts'
import { sheetOpen } from '../../components/ui/BottomSheet'
import { menuOpen } from '../menuOpen'

/** Opens the view, and the browser's full screen when allowed (call from a click) */
export function enterFullScreen() {
  setNowPlayingOpen(true)
  document.documentElement.requestFullscreen?.().catch(() => {})
}

export function leaveFullScreen() {
  setNowPlayingOpen(false)
  if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {})
}

export default function FullScreenPlayer() {
  const open = useMusicStore(s => s.nowPlayingOpen)
  const track = useMusicStore(selectCurrentTrack)
  const videoOn = useMusicStore(s => s.episodeVideo)

  // Leaving the browser's full screen (Escape) closes the view too
  useEffect(() => {
    if (!open) return
    const onChange = () => { if (!document.fullscreenElement) setNowPlayingOpen(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !sheetOpen() && !menuOpen()) leaveFullScreen() }
    document.addEventListener('fullscreenchange', onChange)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('fullscreenchange', onChange)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  if (!open || !track) return null
  return (
    <div data-testid="full-screen-player" role="region" aria-label="Full screen player"
      className="fixed inset-0 z-[60] hidden overflow-y-auto overscroll-y-contain bg-neutral-950 pb-24 md:block"
      style={{ backgroundImage: 'linear-gradient(to bottom, rgba(80, 80, 80, 0.55), rgba(10, 10, 10, 0) 70%)' }}>
      <div className="sticky top-0 flex items-center justify-between px-6 py-4">
        <p className="truncate font-bold">Now playing</p>
        {track.kind === 'podcast' && <WatchButton track={track} size={20} inline />}
        <button type="button" onClick={leaveFullScreen} aria-label="Exit full screen" title="Exit full screen"
          className="rounded-full p-2 text-neutral-300 hover:bg-white/10 hover:text-primary">
          <Minimize2 size={20} />
        </button>
      </div>
      <div className="flex justify-center px-6 py-4">
        {track.kind === 'podcast' && videoOn && youtubeIdOf(track)
          ? <EpisodeVideo key={track.id} videoId={youtubeIdOf(track)!} className="max-w-[min(48rem,70vh)]" />
          : <img src={thumbnailUrl(track.thumbnailUrl)} alt=""
              className="aspect-square w-full max-w-[min(36rem,60vh)] rounded-xl object-cover bg-neutral-800 shadow-2xl" />}
      </div>
      <div className="mx-auto grid max-w-5xl gap-4 px-6 pb-6 pt-4 md:grid-cols-2">
        {track.kind !== 'podcast' && <ArtistCard className="rounded-lg bg-neutral-900" />}
        <NextInQueueCard className="rounded-lg bg-neutral-900" onOpenQueue={() => { leaveFullScreen(); useMusicStore.setState({ panel: 'queue' }) }} />
      </div>
    </div>
  )
}
