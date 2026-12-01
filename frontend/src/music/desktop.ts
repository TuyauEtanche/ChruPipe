/**
 * ChruPipe Music on computers: the Your Library panel on the left, the
 * player bar at the bottom and the panel on the right. Pure helpers (tested).
 */
import type { FollowedArtist, MusicCollection, MusicPlaylistSummary } from '../types'
import type { SidePanel } from './useMusicStore'
import { artistPath, musicPlaylistPath, songCount } from './library'
import { collectionPath } from './CollectionGrid'

/** Pressing the queue (or song) button again closes the panel */
export function nextPanel(current: SidePanel, wanted: SidePanel): SidePanel {
  return current === wanted ? 'hidden' : wanted
}

export function clampVolume(volume: number): number {
  if (!Number.isFinite(volume)) return 1
  return Math.min(1, Math.max(0, volume))
}

export type LibraryFilter = 'all' | 'playlists' | 'artists' | 'albums'

export const LIBRARY_FILTERS: { id: Exclude<LibraryFilter, 'all'>; label: string }[] = [
  { id: 'playlists', label: 'Playlists' },
  { id: 'artists', label: 'Artists' },
  { id: 'albums', label: 'Albums' },
]

export interface LibraryItem {
  key: string
  kind: 'liked' | 'device' | 'playlist' | 'artist' | 'album'
  title: string
  subtitle: string
  covers: string[]
  to: string
}

interface LibrarySources {
  likedCount: number
  savedSongCount: number
  playlists: MusicPlaylistSummary[]
  artists: FollowedArtist[]
  saved: MusicCollection[]
}

/** Everything in Your Library, Liked songs and On this device pinned at the top */
export function libraryItems(src: LibrarySources, filter: LibraryFilter): LibraryItem[] {
  const items: LibraryItem[] = []
  const want = (f: LibraryFilter) => filter === 'all' || filter === f
  if (want('playlists')) {
    items.push({ key: 'liked', kind: 'liked', title: 'Liked songs', subtitle: `Playlist · ${songCount(src.likedCount)}`, covers: [], to: '/music/liked' })
  }
  if (filter === 'all') {
    items.push({ key: 'device', kind: 'device', title: 'On this device', subtitle: src.savedSongCount > 0 ? `Downloaded · ${songCount(src.savedSongCount)}` : 'Downloaded', covers: [], to: '/offline' })
  }
  if (want('playlists')) {
    for (const p of src.playlists) {
      items.push({ key: `p${p.id}`, kind: 'playlist', title: p.name, subtitle: `Playlist · ${songCount(p.trackCount)}`, covers: p.covers, to: musicPlaylistPath(p.id) })
    }
  }
  for (const c of src.saved) {
    const isAlbum = c.kind === 'album'
    if (isAlbum ? !want('albums') : !want('playlists')) continue
    items.push({
      key: `s${c.url}`, kind: isAlbum ? 'album' : 'playlist', title: c.title,
      subtitle: `${isAlbum ? 'Album' : 'Playlist'}${c.subtitle ? ` · ${c.subtitle}` : ''}`,
      covers: c.thumbnailUrl ? [c.thumbnailUrl] : [],
      to: collectionPath(c),
    })
  }
  if (want('artists')) {
    for (const a of src.artists) {
      items.push({ key: `a${a.channelId}`, kind: 'artist', title: a.name, subtitle: 'Artist', covers: a.thumbnailUrl ? [a.thumbnailUrl] : [], to: artistPath(a) })
    }
  }
  return items
}

/**
 * Clicking the cover in the player bar: the panel on the right shows the
 * song (where there is room for it, wide screens); otherwise full screen.
 */
export function coverClickOpens(wideScreen: boolean): 'panel' | 'fullScreen' {
  return wideScreen ? 'panel' : 'fullScreen'
}
