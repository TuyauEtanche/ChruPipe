/**
 * Your Library (the page on phones, the panel on computers): what's in it,
 * the filter chips, the sort order and the downloaded badges. Pure helpers
 * (tested); the screens are pages/MusicLibrary.tsx and desktop/LibraryPanel.tsx.
 */
import type { FollowedArtist, MusicCollection, MusicPlaylistSummary } from '../types'
import type { PodcastSubscription } from '../features/podcast/types'
import { artistPath, musicPlaylistPath, songCount } from './library'
import { collectionPath } from './CollectionGrid'
import { podcastShowPath } from '../features/podcast/podcast'

export type LibraryFilter = 'all' | 'playlists' | 'podcasts' | 'artists' | 'albums' | 'downloaded'
export type LibrarySort = 'recents' | 'added' | 'az'
export type LibraryView = 'list' | 'grid'

export const LIBRARY_FILTERS: { id: Exclude<LibraryFilter, 'all'>; label: string }[] = [
  { id: 'playlists', label: 'Playlists' },
  { id: 'podcasts', label: 'Podcasts' },
  { id: 'artists', label: 'Artists' },
  { id: 'albums', label: 'Albums' },
  { id: 'downloaded', label: 'Downloaded' },
]

export const LIBRARY_SORTS: { id: LibrarySort; label: string }[] = [
  { id: 'recents', label: 'Recents' },
  { id: 'added', label: 'Recently added' },
  { id: 'az', label: 'Alphabetical' },
]

/** How much of a list is saved on this device */
export interface ListDownload { saved: number; coming: number }

export interface LibraryItem {
  key: string
  kind: 'liked' | 'device' | 'playlist' | 'artist' | 'album' | 'podcast'
    // Videos Library only
    | 'watchlater' | 'history' | 'channel'
  title: string
  subtitle: string
  covers: string[]
  to: string
  /** When it joined your library (ms), 0 if unknown */
  addedAt: number
  /** 'done': saved on this device; 'coming': downloading now */
  download: 'done' | 'coming' | null
  /** Always at the top, whatever the sort (Liked songs, On this device) */
  pinned: boolean
}

export interface LibrarySources {
  likedCount: number
  savedSongCount: number
  playlists: MusicPlaylistSummary[]
  artists: FollowedArtist[]
  saved: MusicCollection[]
  /** Followed podcast shows (absent: none, or not loaded yet) */
  podcasts?: PodcastSubscription[]
  /** Lists saved on this device, by their page (e.g. /music/playlist/3) */
  downloads?: Record<string, ListDownload>
}

export function downloadState(d: ListDownload | undefined): LibraryItem['download'] {
  if (!d) return null
  if (d.coming > 0) return 'coming'
  return d.saved > 0 ? 'done' : null
}

/** Everything in Your Library, Liked songs and On this device first */
export function libraryItems(src: LibrarySources, filter: LibraryFilter): LibraryItem[] {
  const downloads = src.downloads ?? {}
  const all: LibraryItem[] = []
  const add = (item: Omit<LibraryItem, 'download' | 'pinned'> & { pinned?: boolean }) =>
    all.push({ pinned: false, ...item, download: item.kind === 'device' ? 'done' : downloadState(downloads[item.to]) })

  add({ key: 'liked', kind: 'liked', title: 'Liked songs', subtitle: `Playlist · ${songCount(src.likedCount)}`, covers: [], to: '/music/liked', addedAt: 0, pinned: true })
  add({
    key: 'device', kind: 'device', title: 'On this device',
    subtitle: src.savedSongCount > 0 ? `Downloaded · ${songCount(src.savedSongCount)}` : 'Downloaded',
    covers: [], to: '/offline', addedAt: 0, pinned: true,
  })
  for (const p of src.playlists) {
    add({ key: `p${p.id}`, kind: 'playlist', title: p.name, subtitle: `Playlist · ${songCount(p.trackCount)}`, covers: p.covers, to: musicPlaylistPath(p.id), addedAt: p.updatedAt })
  }
  src.saved.forEach((c, i) => {
    const isAlbum = c.kind === 'album'
    add({
      key: `s${c.url}`, kind: isAlbum ? 'album' : 'playlist', title: c.title,
      subtitle: `${isAlbum ? 'Album' : 'Playlist'}${c.subtitle ? ` · ${c.subtitle}` : ''}`,
      covers: c.thumbnailUrl ? [c.thumbnailUrl] : [],
      to: collectionPath(c),
      // The server sends newest first; older servers don't say when
      addedAt: c.savedAt ?? -i,
    })
  })
  for (const a of src.artists) {
    add({ key: `a${a.channelId}`, kind: 'artist', title: a.name, subtitle: 'Artist', covers: a.thumbnailUrl ? [a.thumbnailUrl] : [], to: artistPath(a), addedAt: a.followedAt })
  }
  for (const s of src.podcasts ?? []) {
    add({
      key: `pod${s.showId}`, kind: 'podcast', title: s.show.title,
      subtitle: `Podcast${s.show.publisher ? ` · ${s.show.publisher}` : ''}`,
      covers: s.show.thumbnailUrl ? [s.show.thumbnailUrl] : [],
      to: podcastShowPath(s.showId), addedAt: Date.parse(s.subscribedAt) || 0,
    })
  }
  return all.filter(item => matchesFilter(item, filter))
}

export function matchesFilter(item: LibraryItem, filter: LibraryFilter): boolean {
  switch (filter) {
    case 'all': return true
    case 'playlists': return item.kind === 'liked' || item.kind === 'playlist'
    case 'podcasts': return item.kind === 'podcast'
    case 'artists': return item.kind === 'artist'
    case 'albums': return item.kind === 'album'
    case 'downloaded': return item.download !== null
  }
}

/**
 * Pinned ones first, then: Recents (last opened on this device, or added),
 * Recently added, or A–Z. `opened` maps a page to when it was last opened.
 */
export function sortLibrary(items: LibraryItem[], sort: LibrarySort, opened: Record<string, number> = {}): LibraryItem[] {
  const recency = (i: LibraryItem) => sort === 'recents' ? Math.max(opened[i.to] ?? 0, i.addedAt) : i.addedAt
  const rest = items.filter(i => !i.pinned)
  if (sort === 'az') rest.sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }))
  else rest.sort((a, b) => recency(b) - recency(a))
  return [...items.filter(i => i.pinned), ...rest]
}

/** The search box above the list: title or subtitle, any case */
export function searchLibrary(items: LibraryItem[], text: string): LibraryItem[] {
  const q = text.trim().toLocaleLowerCase()
  if (!q) return items
  return items.filter(i => i.title.toLocaleLowerCase().includes(q) || i.subtitle.toLocaleLowerCase().includes(q))
}

/** Pages that count as opening something in your library (for Recents) */
export function libraryPageOf(pathname: string, search: string): string | null {
  if (/^\/music\/(playlist|artist|podcast)\/[^/]+$/.test(pathname) || pathname === '/music/liked' || pathname === '/offline') return pathname
  if (pathname === '/music/collection' && search) return pathname + search
  // The Videos Library's playlists and channels
  if (/^\/playlist\/[^/]+$/.test(pathname)) return pathname
  if (pathname === '/channel' && search.startsWith('?url=')) return pathname + search
  return null
}

/** Keeps the newest `limit` pages */
export function rememberOpened(opened: Record<string, number>, page: string, at: number, limit = 200): Record<string, number> {
  const next = { ...opened, [page]: at }
  const keys = Object.keys(next)
  if (keys.length <= limit) return next
  return Object.fromEntries(keys.sort((a, b) => next[b] - next[a]).slice(0, limit).map(k => [k, next[k]]))
}

/** "Downloading 3 of 12" above the list, or null when nothing is coming */
export function downloadingLine(finished: number, active: number): string | null {
  if (active <= 0) return null
  const total = finished + active
  return `Downloading ${Math.min(finished + 1, total)} of ${total}`
}

/** What the list says when nothing matches */
export function emptyLibraryHint(filter: LibraryFilter, searching: boolean): string {
  if (searching) return 'Nothing in your library matches that.'
  switch (filter) {
    case 'podcasts': return 'Search for a podcast and tap Follow.'
    case 'artists': return 'Open an artist and tap Follow.'
    case 'albums': return 'Open an album and tap the bookmark to keep it here.'
    case 'downloaded': return 'Tap the download button on an album or playlist to keep it on this device.'
    default: return 'Open an album or playlist and tap the bookmark to keep it here.'
  }
}
