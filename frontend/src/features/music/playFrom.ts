/**
 * The play buttons on Home's tiles and cards: fetch the list's songs, then
 * play them from the top. `sourceOf` (tested) reads what a page link is.
 */
import { musicApi } from '../../api/client'
import type { MusicTrack } from '../../types'
import { playTracks } from '../../player/player'

export type PlaySource =
  | { kind: 'liked' }
  | { kind: 'playlist'; id: number }
  | { kind: 'collection'; url: string }
  | { kind: 'artist'; channelId: string }

/** What a Your Library link plays, or null when it has no play button */
export function sourceOf(to: string): PlaySource | null {
  if (to === '/music/liked') return { kind: 'liked' }
  const playlist = /^\/music\/playlist\/(\d+)$/.exec(to)
  if (playlist) return { kind: 'playlist', id: Number(playlist[1]) }
  const artist = /^\/music\/artist\/([^/?#]+)$/.exec(to)
  if (artist) return { kind: 'artist', channelId: decodeURIComponent(artist[1]) }
  if (to.startsWith('/music/collection?')) {
    const url = new URLSearchParams(to.slice(to.indexOf('?'))).get('url')
    if (url) return { kind: 'collection', url }
  }
  return null
}

/** A list's songs, and the name its page shows */
export async function listOf(source: PlaySource): Promise<{ title: string; tracks: MusicTrack[] }> {
  switch (source.kind) {
    case 'liked': return { title: 'Liked songs', tracks: await musicApi.likes() }
    case 'playlist': {
      const playlist = await musicApi.playlist(source.id)
      return { title: playlist.name, tracks: playlist.entries.map(e => e.track) }
    }
    case 'collection': {
      const { title, tracks } = await musicApi.collection(source.url)
      return { title, tracks }
    }
    case 'artist': {
      const artist = await musicApi.artist(source.channelId)
      return { title: artist.name, tracks: artist.topSongs }
    }
  }
}

/** Plays a list from the top; false when it has no songs or can't load */
export async function playFrom(to: string): Promise<boolean> {
  const source = sourceOf(to)
  if (!source) return false
  try {
    const { title, tracks } = await listOf(source)
    if (tracks.length === 0) return false
    playTracks(tracks, 0, { title, to })
    return true
  } catch {
    return false
  }
}
