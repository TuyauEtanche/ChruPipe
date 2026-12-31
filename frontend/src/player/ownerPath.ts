import type { MusicTrack } from '../types'
import { artistPath } from '../features/music/library'
import { podcastShowPath } from '../features/podcast/podcast'

/** Where the name under the title goes: the show for an episode, the artist for a song */
export function ownerPath(track: MusicTrack): string {
  if (track.kind === 'podcast' && track.showId != null) return podcastShowPath(track.showId)
  return artistPath(track)
}
