/** Which entries the player's ⋯ menu has, in order, with their wording. Entries that don't apply are left out. */
import type { EpisodeDownload } from '../features/podcast/podcastEpisodes'

export type PlayerMenuId = 'video' | 'openVideos' | 'played' | 'download' | 'show' | 'playlist' | 'radio' | 'sleep' | 'artist'

export interface PlayerMenuEntry {
  id: PlayerMenuId
  label: string
  /** A second, smaller line */
  detail?: string
}

interface Common {
  canDownload: boolean
  download: EpisodeDownload['state']
}

/** By kind of track, so that a song cannot be given an episode's entries */
export type PlayerMenuState = Common & (
  /** `hasVideo` false: publisher audio, which has no video */
  | { kind: 'podcast'; videoOn: boolean; hasShow: boolean; hasVideo?: boolean }
  /** `sleep`: the running timer's time left or "End of song", null when off */
  | { kind: 'music'; hasArtist: boolean; sleep: string | null }
)

const DOWNLOAD_LABEL: Record<EpisodeDownload['state'], string> = {
  none: 'Download to this device',
  working: 'Stop downloading',
  saved: 'Remove download',
  failed: 'Try downloading again',
}

export function playerMenuEntries(state: PlayerMenuState): PlayerMenuEntry[] {
  const download: PlayerMenuEntry[] = state.canDownload ? [{ id: 'download', label: DOWNLOAD_LABEL[state.download] }] : []
  if (state.kind === 'podcast') {
    const video: PlayerMenuEntry[] = state.hasVideo === false ? [] : [
      { id: 'video', label: state.videoOn ? 'Back to the cover' : 'Watch video' },
      { id: 'openVideos', label: 'Open in Videos' },
    ]
    return [
      ...video,
      { id: 'played', label: 'Mark as played' },
      ...download,
      ...(state.hasShow ? [{ id: 'show', label: 'Go to show' } as const] : []),
    ]
  }
  return [
    { id: 'playlist', label: 'Add to playlist' },
    { id: 'radio', label: 'Start radio', detail: "Replaces what's up next with similar songs" },
    ...download,
    { id: 'sleep', label: 'Sleep timer', ...(state.sleep ? { detail: state.sleep } : {}) },
    ...(state.hasArtist ? [{ id: 'artist', label: 'Go to artist' } as const] : []),
  ]
}
