/**
 * What's saved on this device, for the screens to show. The database (db.ts)
 * is the source of truth; this is a copy that updates as downloads progress.
 */
import { create } from 'zustand'
import { listItems, listLists } from './db'
import { offlineKey, type OfflineItem, type OfflineKind, type OfflineList, type SongQuality } from './types'

const SONG_QUALITY_KEY = 'chrupipe:song-quality'

function storedSongQuality(): SongQuality {
  try {
    return localStorage.getItem(SONG_QUALITY_KEY) === 'saver' ? 'saver' : 'normal'
  } catch {
    return 'normal'
  }
}

interface OfflineState {
  /** Signed-in profile; null before sign-in */
  owner: number | null
  /** May this profile save videos (they need the server, see downloader.ts) */
  canSaveVideos: boolean
  items: Record<string, OfflineItem>
  /** Saved albums and playlists */
  lists: Record<string, OfflineList>
  /** Downloads that lost the connection and try again by themselves. Only on screen, never stored */
  waiting: Record<string, true>
  loaded: boolean
  /** The browser's guess at space used and available for ChruPipe on this device */
  estimate: { usage?: number; quota?: number } | null
  /** iOS promised not to clear downloads when space runs low */
  persisted: boolean | null
  /** Size of songs saved from now on (remembered on this device) */
  songQuality: SongQuality
}

export const useOfflineStore = create<OfflineState>(() => ({
  owner: null,
  canSaveVideos: false,
  items: {},
  lists: {},
  waiting: {},
  loaded: false,
  estimate: null,
  persisted: null,
  songQuality: storedSongQuality(),
}))

/** Changes the size of songs saved from now on (songs already saved stay) */
export function setSongQuality(songQuality: SongQuality) {
  try { localStorage.setItem(SONG_QUALITY_KEY, songQuality) } catch { /* private window */ }
  useOfflineStore.setState({ songQuality })
}

/** Reads everything again from the database */
export async function refreshOffline(): Promise<void> {
  const { owner } = useOfflineStore.getState()
  if (owner == null) return
  try {
    const [items, lists] = await Promise.all([listItems(owner), listLists(owner)])
    if (useOfflineStore.getState().owner !== owner) return
    useOfflineStore.setState({
      items: Object.fromEntries(items.map(i => [i.key, i])),
      lists: Object.fromEntries(lists.map(l => [l.key, l])),
      loaded: true,
    })
  } catch {
    useOfflineStore.setState({ loaded: true })
  }
  void refreshEstimate()
}

export async function refreshEstimate(): Promise<void> {
  try {
    const storage = navigator.storage
    const [estimate, persisted] = await Promise.all([
      storage?.estimate ? storage.estimate() : Promise.resolve(null),
      storage?.persisted ? storage.persisted() : Promise.resolve(null),
    ])
    useOfflineStore.setState({ estimate, persisted })
  } catch { /* not available (http) */ }
}

/** Shows a change made by the downloader right away */
export function showItem(item: OfflineItem) {
  if (item.owner !== useOfflineStore.getState().owner) return
  setWaiting(item.key, false) // it moved on
  useOfflineStore.setState(s => ({ items: { ...s.items, [item.key]: item } }))
}

/** Marks a download as waiting for the connection to come back, or not any more */
export function setWaiting(key: string, on: boolean) {
  if (!!useOfflineStore.getState().waiting[key] === on) return
  useOfflineStore.setState(s => {
    const waiting = { ...s.waiting }
    if (on) waiting[key] = true
    else delete waiting[key]
    return { waiting }
  })
}

export function hideItem(key: string) {
  setWaiting(key, false)
  useOfflineStore.setState(s => {
    const items = { ...s.items }
    delete items[key]
    return { items }
  })
}

export function showList(list: OfflineList) {
  if (list.owner !== useOfflineStore.getState().owner) return
  useOfflineStore.setState(s => ({ lists: { ...s.lists, [list.key]: list } }))
}

export function hideList(key: string) {
  useOfflineStore.setState(s => {
    const lists = { ...s.lists }
    delete lists[key]
    return { lists }
  })
}

/** This song or video as saved on the phone, if it is (or is on its way) */
export function useSaved(kind: OfflineKind, id: string): OfflineItem | undefined {
  return useOfflineStore(s => (s.owner == null ? undefined : s.items[offlineKey(s.owner, kind, id)]))
}
