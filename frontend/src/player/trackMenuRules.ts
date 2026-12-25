/** What a track's ⋮ menu offers: liking, playlists and radio are for songs, not podcast episodes */
import type { MusicTrack } from '../types'

export function trackMenuRules(track: Pick<MusicTrack, 'kind' | 'artist' | 'showId'>, liked: boolean) {
  const episode = track.kind === 'podcast'
  return {
    radio: !episode,
    /** An episode liked before can still be removed from Liked songs */
    like: liked ? 'remove' as const : episode ? null : 'add' as const,
    playlist: !episode,
    goTo: episode ? (track.showId != null ? 'Go to show' : null) : (track.artist ? 'Go to artist' : null),
  }
}
