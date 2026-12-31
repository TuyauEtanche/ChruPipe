/** The song's or episode's copy on this device, and what can be done about it (nothing when nobody is signed in here) */
import type { MusicTrack } from '../types'
import { removeSaved, saveSongs } from '../offline/downloader'
import { useOfflineStore, useSaved } from '../offline/useOfflineStore'
import { episodeDownloadState } from '../features/podcast/podcastEpisodes'

export function useTrackDownload(track: MusicTrack) {
  const canDownload = useOfflineStore(s => s.owner != null)
  const saved = useSaved('song', track.id)
  return {
    canDownload,
    download: episodeDownloadState(saved),
    start: () => { void saveSongs([track]) },
    remove: () => { if (saved) void removeSaved(saved.key) },
  }
}
