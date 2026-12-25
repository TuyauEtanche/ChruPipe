/**
 * What a playlist page shows: the loaded songs, optionally filtered by a
 * search text and sorted. Pure and local: nothing here asks the server, and
 * the playlist itself (its saved order) is never changed by it.
 */
import type { MusicPlaylistEntry, MusicTrack } from '../../types'

export type PlaylistSort = 'order' | 'title' | 'artist'

export const PLAYLIST_SORTS: { id: PlaylistSort; label: string }[] = [
  { id: 'order', label: 'Playlist order' },
  { id: 'title', label: 'Title' },
  { id: 'artist', label: 'Artist' },
]

const norm = (s: string | undefined | null) => (s ?? '').toLocaleLowerCase().trim()

/**
 * Every word typed must appear in the title or the artist (any case).
 * Blank text keeps everything.
 */
export function filterEntries(entries: MusicPlaylistEntry[], text: string): MusicPlaylistEntry[] {
  const words = norm(text).split(/\s+/).filter(Boolean)
  if (words.length === 0) return entries
  return entries.filter(({ track }) => {
    const hay = `${norm(track.title)} ${norm(track.artist)}`
    return words.every(w => hay.includes(w))
  })
}

const compare = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true })

/**
 * Sorts a copy. 'order' keeps the saved order. Ties keep their saved order
 * (so sorting by artist groups an artist's songs in playlist order), and
 * songs with no artist go last when sorting by artist.
 */
export function sortEntries(entries: MusicPlaylistEntry[], sort: PlaylistSort): MusicPlaylistEntry[] {
  if (sort === 'order') return entries
  const position = new Map(entries.map((e, i) => [e, i]))
  const key = (e: MusicPlaylistEntry) => sort === 'title' ? e.track.title ?? '' : (e.track.artist ?? '').trim()
  return [...entries].sort((a, b) => {
    const ka = key(a), kb = key(b)
    if (sort === 'artist' && (ka === '') !== (kb === '')) return ka === '' ? 1 : -1
    return compare(ka, kb) || position.get(a)! - position.get(b)!
  })
}

export interface PlaylistView {
  entries: MusicPlaylistEntry[]
  /** A search text or a sort is on, so positions on screen aren't playlist positions */
  changed: boolean
  /** A search text is on */
  filtered: boolean
}

export function viewPlaylist(entries: MusicPlaylistEntry[], text: string, sort: PlaylistSort): PlaylistView {
  const filtered = norm(text) !== ''
  return {
    entries: sortEntries(filterEntries(entries, text), sort),
    filtered,
    changed: filtered || sort !== 'order',
  }
}

/**
 * What the header's Play and Shuffle use: the list as shown while a search or
 * a sort is on, otherwise the whole playlist in its saved order. A search
 * with no matches gives an empty list (so nothing starts).
 */
export function listToPlay(all: MusicPlaylistEntry[], view: PlaylistView): MusicTrack[] {
  return (view.changed ? view.entries : all).map(e => e.track)
}
