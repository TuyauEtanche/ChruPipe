/**
 * The one rule both removal paths share (the sweep in autoCleanup.ts and the download pass in autoDownload.ts):
 * may this episode's auto-download be deleted right now? Ask with the item as it is at that moment, right before
 * deleting: it may have been saved by hand, or started playing, while something else was being removed.
 */
import type { OfflineItem } from '../../offline/types'
import { DONE_REMAINING_S, type EpisodeProgress } from './episodeProgress'

export interface PlayerNow {
  /** The track loaded in the Music player */
  currentId: string | null
  playing: boolean
  /** Where it is paused (seconds); 0 after the queue ran out */
  resumeAt: number
}

/**
 * Finished, saved by the rule (never by hand), and not held by the player. "Finished" starts at 97%, which on a
 * long episode leaves minutes to hear: while it is the current track it stays unless it is at the very end.
 */
export function mayRemoveAuto(
  item: Pick<OfflineItem, 'id' | 'source' | 'auto' | 'duration'>,
  progress: (Pick<EpisodeProgress, 'done'> & { position?: number; duration?: number }) | undefined,
  player: PlayerNow,
): boolean {
  if (item.source !== 'podcast' || item.auto !== true || progress?.done !== true) return false
  if (player.currentId !== item.id) return true
  if (player.playing) return false
  const duration = progress.duration || item.duration
  // The saved position counts too: at the end of the queue the player goes back to 0
  return duration > 0 && duration - Math.max(player.resumeAt, progress.position ?? 0) <= DONE_REMAINING_S
}
