/** Which entries the player's ⋯ menu has, in order, with their wording. Entries that don't apply are left out. */
import type { EpisodeDownload } from './podcastEpisodes'

export type PlayerMenuId = 'video' | 'openVideos' | 'played' | 'download' | 'show'

export interface PlayerMenuEntry { id: PlayerMenuId; label: string }

export interface PlayerMenuState {
  videoOn: boolean
  canDownload: boolean
  download: EpisodeDownload['state']
  hasShow: boolean
  /** False for publisher audio, which has no video */
  hasVideo?: boolean
}

const DOWNLOAD_LABEL: Record<EpisodeDownload['state'], string> = {
  none: 'Download to this device',
  working: 'Stop downloading',
  saved: 'Remove download',
  failed: 'Try downloading again',
}

export function playerMenuEntries(state: PlayerMenuState): PlayerMenuEntry[] {
  const entries: PlayerMenuEntry[] = []
  if (state.hasVideo !== false) {
    entries.push({ id: 'video', label: state.videoOn ? 'Back to the cover' : 'Watch video' }, { id: 'openVideos', label: 'Open in Videos' })
  }
  entries.push({ id: 'played', label: 'Mark as played' })
  if (state.canDownload) entries.push({ id: 'download', label: DOWNLOAD_LABEL[state.download] })
  if (state.hasShow) entries.push({ id: 'show', label: 'Go to show' })
  return entries
}
