/**
 * What's saved on this phone, for the screens to show. The database (db.ts)
 * is the source of truth; this is a copy that updates as downloads progress.
 */
import { create } from 'zustand'
import { listItems } from './db'
import { offlineKey, type OfflineItem, type OfflineKind } from './types'

interface OfflineState {
  /** Signed-in profile; null before sign-in */
  owner: number | null
  /** May this profile save videos (they need the server, see downloader.ts) */
  canSaveVideos: boolean
  items: Record<string, OfflineItem>
  loaded: boolean
  /** The browser's guess at space used and available for ChruPipe on this device */
  estimate: { usage?: number; quota?: number } | null
  /** iOS promised not to clear downloads when space runs low */
  persisted: boolean | null
}

export const useOfflineStore = create<OfflineState>(() => ({
  owner: null,
  canSaveVideos: false,
  items: {},
  loaded: false,
  estimate: null,
  persisted: null,
}))

/** Reads everything again from the database */
export async function refreshOffline(): Promise<void> {
  const { owner } = useOfflineStore.getState()
  if (owner == null) return
  try {
    const items = await listItems(owner)
    if (useOfflineStore.getState().owner !== owner) return
    useOfflineStore.setState({ items: Object.fromEntries(items.map(i => [i.key, i])), loaded: true })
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
  useOfflineStore.setState(s => ({ items: { ...s.items, [item.key]: item } }))
}

export function hideItem(key: string) {
  useOfflineStore.setState(s => {
    const items = { ...s.items }
    delete items[key]
    return { items }
  })
}

/** This song or video as saved on the phone, if it is (or is on its way) */
export function useSaved(kind: OfflineKind, id: string): OfflineItem | undefined {
  return useOfflineStore(s => (s.owner == null ? undefined : s.items[offlineKey(s.owner, kind, id)]))
}
