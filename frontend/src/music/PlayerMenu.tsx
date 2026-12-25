/** The player's ⋯ menu: everything that doesn't need a button of its own, for a song or an episode */
import { useNavigate } from 'react-router-dom'
import { ArrowDownToLine, CircleCheck, ListPlus, Moon, Podcast, Radio, Tv, User, Video } from 'lucide-react'
import BottomSheet from '../components/ui/BottomSheet'
import { showMessage } from '../components/ui/snackbarStore'
import type { MusicTrack } from '../types'
import { thumbnailUrl } from '../utils/playback'
import { finishEpisode, setNowPlayingOpen, startRadio } from './player'
import { playerMenuEntries, type PlayerMenuId, type PlayerMenuState } from './playerMenuEntries'
import { useWatchEpisode } from '../features/podcast/PodcastParts'
import { addToMusicPlaylist } from './library'
import { youtubeIdOf } from './playbackKind'
import { ownerPath } from '../features/podcast/podcast'
import { useSleepLabel } from './useSleepLabel'
import { useTrackDownload } from './useTrackDownload'
import { useMusicStore } from './useMusicStore'

const ICONS: Record<PlayerMenuId, typeof Tv> = {
  video: Tv, openVideos: Video, played: CircleCheck, download: ArrowDownToLine, show: Podcast,
  playlist: ListPlus, radio: Radio, sleep: Moon, artist: User,
}

/** "Start radio" from the menu: the button that used to spin is gone, so say what happens */
export async function startRadioWithMessage(track: MusicTrack) {
  if (useMusicStore.getState().radioLoading) return
  showMessage('Finding similar songs…')
  const added = await startRadio(track)
  showMessage(added > 0 ? 'Similar songs added to the queue' : "Couldn't find similar songs right now")
}

export default function PlayerMenu({ track, onClose, onSleep }: { track: MusicTrack; onClose: () => void; onSleep: () => void }) {
  const videoOn = useMusicStore(s => s.episodeVideo)
  const { canDownload, download, start, remove } = useTrackDownload(track)
  const sleep = useSleepLabel(false)
  const watch = useWatchEpisode()
  const navigate = useNavigate()
  const videoId = youtubeIdOf(track)
  const episode = track.kind === 'podcast'

  const state: PlayerMenuState = episode
    ? { kind: 'podcast', canDownload, download: download.state, videoOn, hasShow: track.showId != null, hasVideo: videoId !== null }
    : { kind: 'music', canDownload, download: download.state, hasArtist: !!track.artist, sleep: sleep.sleep ? sleep.text : null }
  const leave = () => { setNowPlayingOpen(false); navigate(ownerPath(track)) }

  const actions: Record<PlayerMenuId, () => void> = {
    video: () => useMusicStore.setState({ episodeVideo: !videoOn }),
    openVideos: () => { if (videoId) watch(track.id, videoId); setNowPlayingOpen(false) },
    played: () => { void finishEpisode() },
    download: () => {
      if (download.state !== 'none' && download.state !== 'failed') { remove(); return }
      start()
      // A song has no download button on the screen to show it started
      if (!episode) showMessage('Downloading to this device')
    },
    show: leave,
    artist: leave,
    playlist: () => addToMusicPlaylist([track]),
    radio: () => { void startRadioWithMessage(track) },
    sleep: onSleep,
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
          {playerMenuEntries(state).map(entry => {
            const Icon = ICONS[entry.id]
            return (
              <button key={entry.id} type="button" onClick={() => { actions[entry.id](); close() }}
                className="flex min-h-12 w-full items-center gap-3 rounded-lg px-2 py-1 text-left text-sm hover:bg-neutral-800">
                <Icon size={18} className="shrink-0 text-neutral-400" />
                <span className="min-w-0">
                  <span className="block">{entry.label}</span>
                  {entry.detail && <span className="block text-xs text-neutral-400">{entry.detail}</span>}
                </span>
              </button>
            )
          })}
        </>
      )}
    </BottomSheet>
  )
}
