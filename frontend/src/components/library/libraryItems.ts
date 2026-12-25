/**
 * What the Videos and music library lists share: the item shape, the sort
 * orders and the search box. Pure helpers.
 */

export type LibrarySort = 'recents' | 'added' | 'az'
export type LibraryView = 'list' | 'grid'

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
