/**
 * An auto-downloaded episode is removed from the phone as soon as it is finished (not at the next download pass),
 * and the show's next unplayed episode is fetched to keep the newest 5. Hand-saved episodes are never removed.
 * A sweep runs whenever progress, the saved list or the player changes; it is cheap (only saved auto episodes).
 */
import type { PodcastSubscription } from './types'
import { removeSaved } from '../../offline/downloader'
import { offlineKey, type OfflineItem } from '../../offline/types'
import { useOfflineStore } from '../../offline/useOfflineStore'
import { episodeProgress } from './episodeProgress'
import { runAutoDownloadPass } from './autoDownload'
import { isAutoDownload } from './podcastPrefs'
import { mayRemoveAuto, type PlayerNow } from './autoRemoveRule'
import { selectCurrentTrack, useMusicStore } from '../../player/useMusicStore'

/** The sweep's rule: a complete auto-downloaded copy that mayRemoveAuto lets go */
export function shouldRemoveNow(
  item: Pick<OfflineItem, 'id' | 'source' | 'auto' | 'status' | 'duration'>,
  progress: Parameters<typeof mayRemoveAuto>[1],
  player: PlayerNow,
): boolean {
  return item.status === 'done' && mayRemoveAuto(item, progress, player)
}

/** The Music player as it is now */
export function playerNow(): PlayerNow {
  const music = useMusicStore.getState()
  return { currentId: selectCurrentTrack(music)?.id ?? null, playing: music.playing, resumeAt: music.resumeAt }
}

const busy = new Set<string>()

/** One sweep: removes finished auto episodes and refills their shows */
export async function sweepFinishedAuto(getSubs: () => PodcastSubscription[] | undefined): Promise<void> {
  const { owner, loaded, items } = useOfflineStore.getState()
  if (owner == null || !loaded) return
  const shows = new Set<number>()
  for (const key of Object.keys(items)) {
    // Read again each time: something may have changed while the last one was being removed
    const item = useOfflineStore.getState().items[key]
    if (!item || item.owner !== owner || !shouldRemoveNow(item, episodeProgress.get(item.id), playerNow())) continue
    if (busy.has(item.key)) continue
    busy.add(item.key)
    try { await removeSaved(item.key) } finally { busy.delete(item.key) }
    if (item.track?.showId != null) shows.add(item.track.showId)
  }
  for (const showId of shows) {
    const sub = getSubs()?.find(s => s.showId === showId)
    if (sub && isAutoDownload(showId, owner)) await runAutoDownloadPass(sub, { force: true })
  }
}

/** Starts the sweeps; returns the stop function */
export function startAutoCleanup(getSubs: () => PodcastSubscription[] | undefined): () => void {
  const run = () => { void sweepFinishedAuto(getSubs) }
  const stops = [
    episodeProgress.onChange(run),
    useOfflineStore.subscribe((s, prev) => { if (s.items !== prev.items || s.owner !== prev.owner || s.loaded !== prev.loaded) run() }),
    // The player ticks every second: only a change of track or play/pause matters
    useMusicStore.subscribe((s, prev) => { if (s.playing !== prev.playing || (!s.playing && s.resumeAt !== prev.resumeAt) || s.index !== prev.index || s.queue !== prev.queue) run() }),
  ]
  run()
  return () => stops.forEach(stop => stop())
}

/**
 * The video page finished (or reached the watched threshold of) a video: when it is a saved podcast episode, record
 * it as played so the cleanup above sees it, same as the Music player does.
 */
export function markPodcastEpisodeWatched(videoId: string): void {
  const { owner, items } = useOfflineStore.getState()
  if (owner == null) return
  const item = items[offlineKey(owner, 'song', videoId)]
  if (item?.source !== 'podcast') return
  if (episodeProgress.get(videoId)?.done) return
  markEpisodesPlayed([{ videoId, durationSeconds: item.duration }])
}

/**
 * Marks episodes played and writes it at once: the store only tells its listeners (the cleanup) when it writes,
 * and an unwritten mark is lost if the app closes.
 */
export function markEpisodesPlayed(episodes: { videoId: string; durationSeconds?: number | null }[]): void {
  for (const { videoId, durationSeconds } of episodes) {
    const known = episodeProgress.get(videoId)
    const duration = known?.duration || durationSeconds || 0
    if (!known) episodeProgress.record(videoId, duration, duration)
    episodeProgress.markDone(videoId)
  }
  episodeProgress.flush()
}
