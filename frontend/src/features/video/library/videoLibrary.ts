/** What is in the Videos Library. Pure (tested); the screen is pages/Library.tsx. */
import type { LibraryItem, LibrarySort } from '../../../components/library/libraryItems'
import type { PlaylistModel, SubscriptionModel } from '../../../types'

export type VideoLibraryFilter = 'all' | 'playlists' | 'channels'
export type VideoLibrarySort = LibrarySort

export const VIDEO_LIBRARY_FILTERS: { id: Exclude<VideoLibraryFilter, 'all'>; label: string }[] = [
  { id: 'playlists', label: 'Playlists' },
  { id: 'channels', label: 'Channels' },
]

export const channelPath = (url: string) => `/channel?url=${encodeURIComponent(url)}`

const videoCount = (n: number) => `${n} video${n === 1 ? '' : 's'}`

export interface VideoLibrarySources {
  playlists: PlaylistModel[]
  channels: SubscriptionModel[]
  /** Unknown while loading */
  watchLaterCount?: number
}

/** Watch later, History and On this device come first and hide once a chip is picked */
export function videoLibraryItems(src: VideoLibrarySources, filter: VideoLibraryFilter): LibraryItem[] {
  const base = { covers: [] as string[], addedAt: 0, download: null, pinned: false }
  const items: LibraryItem[] = []
  if (filter === 'all') {
    items.push(
      { ...base, key: 'watchlater', kind: 'watchlater', title: 'Watch later', to: '/watchlist', pinned: true,
        subtitle: src.watchLaterCount === undefined ? 'Saved videos' : videoCount(src.watchLaterCount) },
      { ...base, key: 'history', kind: 'history', title: 'History', subtitle: 'Everything you watched', to: '/history', pinned: true },
      { ...base, key: 'device', kind: 'device', title: 'On this device', subtitle: 'Downloaded', to: '/offline', pinned: true },
    )
  }
  if (filter !== 'channels') {
    for (const p of src.playlists) {
      items.push({ ...base, key: `p${p.id}`, kind: 'playlist', title: p.name, subtitle: `Playlist · ${videoCount(p.videoCount)}`,
        covers: p.thumbnailUrl ? [p.thumbnailUrl] : [], to: `/playlist/${p.id}`, addedAt: Date.parse(p.createdAt) || 0 })
    }
  }
  if (filter !== 'playlists') {
    for (const c of src.channels) {
      items.push({ ...base, key: `c${c.id}`, kind: 'channel', title: c.channelName, subtitle: 'Channel',
        covers: c.avatarUrl ? [c.avatarUrl] : [], to: channelPath(c.channelUrl), addedAt: Date.parse(c.subscribedAt) || 0 })
    }
  }
  return items
}
