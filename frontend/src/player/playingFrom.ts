/** "Playing from …" in the music player: which list the queue was started from */
import type { MusicTrack } from '../types'

/** What a play button says about its list; `to` is the list's page, when it has one */
export interface PlayFrom { title: string; to?: string }

/** Kept with the queue: `ids` are the queued songs that came from that list */
export interface PlayingFrom extends PlayFrom { ids: string[] }

/** The list to name for this track: null for Play-next, queued and radio songs, and always for episodes */
export function shownFrom(from: PlayingFrom | null | undefined, track: MusicTrack | null | undefined): PlayingFrom | null {
  if (!from || !track || track.kind === 'podcast') return null
  return from.ids.includes(track.id) ? from : null
}
