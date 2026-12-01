/**
 * Playing what's saved on the phone: turns a saved file into a link the
 * <audio>/<video> element can play, with no connection needed.
 */
import { getItem, readFile } from './db'
import { useOfflineStore } from './useOfflineStore'
import { offlineKey, type OfflineItem, type OfflineKind } from './types'

async function savedItem(kind: OfflineKind, id: string): Promise<OfflineItem | undefined> {
  const { owner, items, loaded } = useOfflineStore.getState()
  if (owner == null) return undefined
  const key = offlineKey(owner, kind, id)
  // Right after the app opens the list may not be read yet: ask the database
  const item = loaded ? items[key] : await getItem(key).catch(() => undefined)
  return item?.status === 'done' ? item : undefined
}

/**
 * A blob: link to play a saved song from, with its exact length, or null if
 * it isn't on the phone. Free the link with URL.revokeObjectURL when done.
 */
export async function savedSongFile(id: string): Promise<{ url: string; duration: number } | null> {
  const item = await savedItem('song', id)
  if (!item) return null
  const file = await readFile(item)
  if (file.size === 0) return null
  return { url: URL.createObjectURL(file), duration: item.duration }
}

/** Same for a saved video */
export async function savedVideoFile(id: string): Promise<{ url: string; item: OfflineItem } | null> {
  const item = await savedItem('video', id)
  if (!item) return null
  const file = await readFile(item)
  if (file.size === 0) return null
  return { url: URL.createObjectURL(file), item }
}
