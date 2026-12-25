/**
 * Which lock-screen / Control Center actions to offer, and the metadata to
 * show, for the current playback kind. Pure rules; player.ts applies them to
 * `navigator.mediaSession`.
 */
import type { MusicTrack } from '../types'
import { kindOf } from './playbackKind'

export type SessionAction = 'play' | 'pause' | 'nexttrack' | 'previoustrack' | 'seekto' | 'seekforward' | 'seekbackward'

export const ALL_SESSION_ACTIONS: readonly SessionAction[] =
  ['play', 'pause', 'nexttrack', 'previoustrack', 'seekto', 'seekforward', 'seekbackward']

/**
 * Actions to advertise. Nothing loaded: none.
 * Music: play/pause, previous/next song, seekto (no ±10 s: iPhones show those
 * instead of previous/next when offered).
 * Podcast: play/pause, plus seekto and ±skip (15 s back, 30 s forward) only once
 * the server is known to accept range requests (`streamRanges === true`);
 * unknown (still probing) or false means no seeking is offered. Previous/next
 * are not offered: they would mean other episodes, which isn't intended.
 */
export function plannedActions(track: Pick<MusicTrack, 'kind'> | null, streamRanges: boolean | null): Set<SessionAction> {
  if (!track) return new Set()
  if (kindOf(track) === 'music') return new Set<SessionAction>(['play', 'pause', 'nexttrack', 'previoustrack', 'seekto'])
  const actions = new Set<SessionAction>(['play', 'pause'])
  if (streamRanges === true) for (const a of ['seekto', 'seekforward', 'seekbackward'] as const) actions.add(a)
  return actions
}

/** Title is the song/episode; artist is the artist/show name. Nothing is invented. */
export function plannedMetadata(track: MusicTrack): MediaMetadataInit {
  return {
    title: track.title,
    artist: track.artist,
    artwork: track.thumbnailUrl ? [{ src: track.thumbnailUrl, sizes: '544x544' }] : [],
  }
}
