/** The player's ⋯ menu (episodes): everything that doesn't need a button of its own */
import { useNavigate } from 'react-router-dom'
import { ArrowDownToLine, CircleCheck, Podcast, Tv, Video } from 'lucide-react'
import BottomSheet from '../components/ui/BottomSheet'
import type { MusicTrack } from '../types'
import { thumbnailUrl } from '../utils/playback'
import { finishEpisode, setNowPlayingOpen } from './player'
import { playerMenuEntries, type PlayerMenuId } from './playerMenuEntries'
import { useWatchEpisode } from './PodcastParts'
import { youtubeIdOf } from './playbackKind'
import { ownerPath } from './podcast'
import { useEpisodeDownload } from './useEpisodeDownload'
import { useMusicStore } from './useMusicStore'

const ICONS: Record<PlayerMenuId, typeof Tv> = {
  video: Tv, openVideos: Video, played: CircleCheck, download: ArrowDownToLine, show: Podcast,
}

export default function PlayerMenu({ track, onClose }: { track: MusicTrack; onClose: () => void }) {
  const videoOn = useMusicStore(s => s.episodeVideo)
  const { canDownload, download, start, remove } = useEpisodeDownload(track)
  const watch = useWatchEpisode()
  const navigate = useNavigate()
  const videoId = youtubeIdOf(track)

  const actions: Record<PlayerMenuId, () => void> = {
    video: () => useMusicStore.setState({ episodeVideo: !videoOn }),
    openVideos: () => { if (videoId) watch(track.id, videoId); setNowPlayingOpen(false) },
    played: () => { void finishEpisode() },
    download: () => (download.state === 'none' || download.state === 'failed' ? start() : remove()),
    show: () => { setNowPlayingOpen(false); navigate(ownerPath(track)) },
  }

  return (
    <BottomSheet onClose={onClose} label="More options" zClass="z-[60]"
      className="w-full rounded-t-2xl bg-neutral-900 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:w-96 sm:rounded-2xl">
      {close => (
        <>
          <div className="flex items-center gap-3 pb-3">
            <img src={thumbnailUrl(track.thumbnailUrl)} alt="" className="h-12 w-12 shrink-0 rounded object-cover bg-neutral-800" />
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium">{track.title}</span>
              <span className="block truncate text-xs text-neutral-400">{track.artist}</span>
            </span>
          </div>
          {playerMenuEntries({ videoOn, canDownload, download: download.state, hasShow: track.showId != null, hasVideo: videoId !== null }).map(entry => {
            const Icon = ICONS[entry.id]
            return (
              <button key={entry.id} type="button" onClick={() => { actions[entry.id](); close() }}
                className="flex min-h-12 w-full items-center gap-3 rounded-lg px-2 text-left text-sm hover:bg-neutral-800">
                <Icon size={18} className="text-neutral-400" />{entry.label}
              </button>
            )
          })}
        </>
      )}
    </BottomSheet>
  )
}
