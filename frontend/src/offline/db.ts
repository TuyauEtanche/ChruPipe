/**
 * Where saved songs and videos live on the phone: IndexedDB, the browser's
 * own database, which works in Safari, the Home Screen app and on http.
 *
 * Each file is kept as numbered pieces (1–4 MB each) next to a description of
 * it (OfflineItem). Saving piece by piece means a download that stops halfway
 * (the app closed, the connection dropped) picks up where it left off, and
 * playing a file never loads it all into memory: Safari keeps stored pieces
 * on disk and a Blob made of them just points at them.
 */
import type { OfflineItem, OfflineList } from './types'

const DB_NAME = 'chrupipe-offline'
/** 2: saved albums and playlists (LISTS) */
const DB_VERSION = 2
const ITEMS = 'items'
const PIECES = 'pieces'
const LISTS = 'lists'

interface Piece {
  key: string
  index: number
  /** An ArrayBuffer where the browser can't store files (see savePiece) */
  data: Blob | ArrayBuffer
}

let opening: Promise<IDBDatabase> | null = null

function openDb(): Promise<IDBDatabase> {
  if (opening) return opening
  opening = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(ITEMS)) {
        db.createObjectStore(ITEMS, { keyPath: 'key' }).createIndex('owner', 'owner')
      }
      if (!db.objectStoreNames.contains(PIECES)) {
        db.createObjectStore(PIECES, { keyPath: ['key', 'index'] })
      }
      if (!db.objectStoreNames.contains(LISTS)) {
        db.createObjectStore(LISTS, { keyPath: 'key' }).createIndex('owner', 'owner')
      }
    }
    request.onsuccess = () => {
      const db = request.result
      // Another copy of the app upgraded the database: let it, reopen later
      db.onversionchange = () => { db.close(); opening = null }
      resolve(db)
    }
    request.onerror = () => { opening = null; reject(request.error) }
    request.onblocked = () => { opening = null; reject(new Error('Storage is busy in another window')) }
  })
  return opening
}

function result<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

function finished(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error ?? new Error('Storage write cancelled'))
  })
}

/** All of a file's pieces, in order */
const piecesOf = (key: string) => IDBKeyRange.bound([key, 0], [key, Number.MAX_SAFE_INTEGER])

export async function listItems(owner: number): Promise<OfflineItem[]> {
  const db = await openDb()
  const items = await result(db.transaction(ITEMS).objectStore(ITEMS).index('owner').getAll(owner)) as OfflineItem[]
  return items.sort((a, b) => a.addedAt - b.addedAt)
}

export async function getItem(key: string): Promise<OfflineItem | undefined> {
  const db = await openDb()
  return await result(db.transaction(ITEMS).objectStore(ITEMS).get(key)) as OfflineItem | undefined
}

export async function putItem(item: OfflineItem): Promise<void> {
  const db = await openDb()
  const tx = db.transaction(ITEMS, 'readwrite')
  tx.objectStore(ITEMS).put(item)
  await finished(tx)
}

/**
 * Stores the next piece of a file and the item's new progress together, so
 * the two always agree even if the app is closed in between.
 */
export async function savePiece(item: OfflineItem, data: Blob): Promise<OfflineItem> {
  const updated: OfflineItem = {
    ...item,
    pieces: item.pieces + 1,
    bytes: item.bytes + data.size,
  }
  const write = async (stored: Blob | ArrayBuffer) => {
    const db = await openDb()
    const tx = db.transaction([ITEMS, PIECES], 'readwrite')
    const piece: Piece = { key: item.key, index: item.pieces, data: stored }
    tx.objectStore(PIECES).put(piece)
    tx.objectStore(ITEMS).put(updated)
    await finished(tx)
  }
  if (blobsRefused) {
    await write(await data.arrayBuffer())
    return updated
  }
  try {
    await write(data)
  } catch (e) {
    // Safari can't keep files in the database of a private window (nor in
    // test browsers); plain bytes work everywhere, they just take memory
    // when played
    blobsRefused = true
    console.warn('Saving files as bytes instead:', e)
    await write(await data.arrayBuffer())
  }
  return updated
}

let blobsRefused = false

/** The whole saved file, ready to play (nothing is copied into memory) */
export async function readFile(item: OfflineItem): Promise<Blob> {
  const db = await openDb()
  const pieces = await result(db.transaction(PIECES).objectStore(PIECES).getAll(piecesOf(item.key))) as Piece[]
  return new Blob(pieces.sort((a, b) => a.index - b.index).map(p => p.data), { type: item.mimeType || undefined })
}

/** Forgets a file's pieces (to start it again) and saves the item as given */
export async function resetItem(item: OfflineItem): Promise<void> {
  const db = await openDb()
  const tx = db.transaction([ITEMS, PIECES], 'readwrite')
  tx.objectStore(PIECES).delete(piecesOf(item.key))
  tx.objectStore(ITEMS).put(item)
  await finished(tx)
}

/** Removes a saved song or video from the phone */
export async function deleteItem(key: string): Promise<void> {
  const db = await openDb()
  const tx = db.transaction([ITEMS, PIECES], 'readwrite')
  tx.objectStore(PIECES).delete(piecesOf(key))
  tx.objectStore(ITEMS).delete(key)
  await finished(tx)
}

export async function listLists(owner: number): Promise<OfflineList[]> {
  const db = await openDb()
  const lists = await result(db.transaction(LISTS).objectStore(LISTS).index('owner').getAll(owner)) as OfflineList[]
  return lists.sort((a, b) => a.addedAt - b.addedAt)
}

export async function putList(list: OfflineList): Promise<void> {
  const db = await openDb()
  const tx = db.transaction(LISTS, 'readwrite')
  tx.objectStore(LISTS).put(list)
  await finished(tx)
}

export async function deleteList(key: string): Promise<void> {
  const db = await openDb()
  const tx = db.transaction(LISTS, 'readwrite')
  tx.objectStore(LISTS).delete(key)
  await finished(tx)
}

/** Tests only: start from an empty database */
export async function resetDatabaseForTests(): Promise<void> {
  if (opening) (await opening).close()
  opening = null
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DB_NAME)
    request.onsuccess = () => resolve()
    request.onerror = () => reject(request.error)
  })
}
