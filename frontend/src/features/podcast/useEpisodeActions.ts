/**
 * What a row's buttons do with an episode: play or pause, watch, download,
 * remove, mark played or unplayed. The show page and Music Home share it.
 */
import { playTracks, toggle } from '../../player/player'
import { selectCurrentTrack, useMusicStore } from '../../player/useMusicStore'
import { removeSaved, saveSongs } from '../../offline/downloader'
import { offlineKey } from '../../offline/types'
import { useOfflineStore } from '../../offline/useOfflineStore'
import { markEpisodesPlayed } from './autoCleanup'
import { episodeProgress } from './episodeProgress'
import { useWatchEpisode } from '../../player/PlayerButtons'
import { episodeTrack } from './podcast'
import { episodeDownloadState, type EpisodeDownload } from './podcastEpisodes'
import type { PodcastEpisode, PodcastShow } from './types'
import { useProgressVersion } from './useProgressVersion'

type Show = Pick<PodcastShow, 'id' | 'title' | 'thumbnailUrl'>

export function useEpisodeActions() {
  const current = useMusicStore(selectCurrentTrack)
  const playing = useMusicStore(s => s.playing)
  // Re-render as the playing episode moves, so its row's progress stays fresh
  useMusicStore(s => (current?.kind === 'podcast' ? Math.floor(s.position / 15) : 0))
  useProgressVersion()
  const watch = useWatchEpisode()
  const owner = useOfflineStore(s => s.owner)
  const items = useOfflineStore(s => s.items)

  return {
    currentId: current?.id ?? null,
    playing,
    canDownload: owner != null,
    play: (episode: PodcastEpisode, show: Show) => {
      if (current?.id === episode.videoId) { void toggle(); return }
      playTracks([episodeTrack(episode, show)], 0)
    },
    watch: (e: PodcastEpisode) => watch(e.videoId, e.youtubeId ?? e.videoId),
    downloadOf: (e: PodcastEpisode): EpisodeDownload =>
      episodeDownloadState(owner == null ? undefined : items[offlineKey(owner, 'song', e.videoId)]),
    // A failed copy is replaced by a fresh save
    download: (e: PodcastEpisode, show: Show) => { void saveSongs([episodeTrack(e, show)], { alone: true }) },
    removeDownload: (e: PodcastEpisode) => { if (owner != null) void removeSaved(offlineKey(owner, 'song', e.videoId)) },
    markPlayed: (e: PodcastEpisode) => markEpisodesPlayed([e]),
    markUnplayed: (e: PodcastEpisode) => episodeProgress.reset(e.videoId),
  }
}
