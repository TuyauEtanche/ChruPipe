/**
 * An auto-downloaded episode is removed from the phone as soon as it is finished (not at the next download pass),
 * and the show's next unplayed episode is fetched to keep the newest 5. Hand-saved episodes are never removed.
 * A sweep runs whenever progress, the saved list or the player changes; it is cheap (only saved auto episodes).
 */
import type { PodcastSubscription } from '../types'
import { removeSaved } from '../offline/downloader'
import { offlineKey, type OfflineItem } from '../offline/types'
import { useOfflineStore } from '../offline/useOfflineStore'
import { episodeProgress, type EpisodeProgress } from './episodeProgress'
import { runAutoDownloadPass } from './autoDownload'
import { isAutoDownload } from './podcastPrefs'
import { selectCurrentTrack, useMusicStore } from './useMusicStore'

/**
 * Remove this saved episode now? Only a finished episode the rule saved itself, and not while it is still the
 * track the Music player is playing (it goes once the player moves on or stops).
 */
export function shouldRemoveNow(
  item: Pick<OfflineItem, 'id' | 'source' | 'auto' | 'status'>,
  progress: Pick<EpisodeProgress, 'done'> | undefined,
  playingId: string | null,
  playing: boolean,
): boolean {
  if (item.source !== 'podcast' || item.auto !== true || item.status !== 'done') return false
  if (progress?.done !== true) return false
  return !(playingId === item.id && playing)
}

const busy = new Set<string>()

/** One sweep: removes finished auto episodes and refills their shows */
export async function sweepFinishedAuto(getSubs: () => PodcastSubscription[] | undefined): Promise<void> {
  const { owner, loaded, items } = useOfflineStore.getState()
  if (owner == null || !loaded) return
  const music = useMusicStore.getState()
  const playingId = selectCurrentTrack(music)?.id ?? null
  const shows = new Set<number>()
  for (const item of Object.values(items)) {
    if (item.owner !== owner || !shouldRemoveNow(item, episodeProgress.get(item.id), playingId, music.playing)) continue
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
    useMusicStore.subscribe((s, prev) => { if (s.playing !== prev.playing || s.index !== prev.index || s.queue !== prev.queue) run() }),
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
  const known = episodeProgress.get(videoId)
  if (known?.done) return
  const duration = known?.duration || item.duration || 0
  if (!known) episodeProgress.record(videoId, duration, duration)
  episodeProgress.markDone(videoId)
}
