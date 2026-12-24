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
/** The connection `opening` gave, once it's there */
let current: IDBDatabase | null = null

/** Next time, open a new connection (unless that already happened) */
function forget(db: IDBDatabase) {
  if (current === db) { current = null; opening = null }
}

/**
 * db.transaction(), which throws when the connection is gone (iPhones cut it
 * now and then). The dead one is forgotten, so the next try gets a new one.
 */
function begin(db: IDBDatabase, stores: string | string[], mode?: IDBTransactionMode): IDBTransaction {
  try {
    return db.transaction(stores, mode)
  } catch (e) {
    forget(db)
    throw e
  }
}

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
      db.onversionchange = () => { db.close(); forget(db) }
      db.onclose = () => forget(db)
      current = db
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

/** All of a file's pieces, in order (not its cover) */
const piecesOf = (key: string) => IDBKeyRange.bound([key, 0], [key, Number.MAX_SAFE_INTEGER])

export async function listItems(owner: number): Promise<OfflineItem[]> {
  const db = await openDb()
  const items = await result(begin(db, ITEMS).objectStore(ITEMS).index('owner').getAll(owner)) as OfflineItem[]
  const current = await Promise.all(items.map(i => (i.cover ? withoutOldCover(i) : i)))
  return current.filter(i => i !== undefined).sort((a, b) => a.addedAt - b.addedAt)
}

export async function getItem(key: string): Promise<OfflineItem | undefined> {
  const db = await openDb()
  const item = await result(begin(db, ITEMS).objectStore(ITEMS).get(key)) as OfflineItem | undefined
  return item?.cover ? withoutOldCover(item) : item
}

// ── Covers ──────────────────────────────────────────────────
// A cover is kept next to its file's pieces, as plain bytes, and never inside
// the item. Safari keeps a stored Blob as a file on disk and deletes that file
// when the record holding it is written again, which happens to items all the
// time (progress, status, SponsorBlock). The Blob the app was showing then
// pointed at nothing, and saving it again kept a dead cover for good
// (webkit.org/b/235687).

interface StoredCover {
  key: string
  index: number
  data: ArrayBuffer
  type: string
}

/** Where a cover sits among the pieces: before the first one, outside piecesOf() */
const COVER_INDEX = -1
/** An old cover that can't be read by then is given up on, so the list still opens */
const OLD_COVER_TIMEOUT_MS = 5000

/** Keeps an item's cover. Gives the item as it is now, or undefined if it was removed meanwhile */
export async function putCover(key: string, data: ArrayBuffer, type: string): Promise<OfflineItem | undefined> {
  const db = await openDb()
  const tx = begin(db, [ITEMS, PIECES], 'readwrite')
  const done = finished(tx)
  done.catch(() => {}) // reported by the await below
  let item = await result(tx.objectStore(ITEMS).get(key)) as OfflineItem | undefined
  if (item) {
    item = { ...item, hasCover: true }
    const cover: StoredCover = { key, index: COVER_INDEX, data, type }
    tx.objectStore(PIECES).put(cover)
    tx.objectStore(ITEMS).put(item)
  }
  await done
  return item
}

/** The saved cover picture, if there is one */
export async function readCover(key: string): Promise<Blob | undefined> {
  const db = await openDb()
  const cover = await result(begin(db, PIECES).objectStore(PIECES).get([key, COVER_INDEX])) as StoredCover | undefined
  return cover && new Blob([cover.data], { type: cover.type })
}

/** The bytes of a cover saved by an older version; null when Safari lost its file */
async function oldCoverBytes(cover: Blob): Promise<ArrayBuffer | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const bytes = await Promise.race([
      cover.arrayBuffer(),
      new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), OLD_COVER_TIMEOUT_MS) }),
    ])
    return bytes && bytes.byteLength > 0 ? bytes : null
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Takes the cover out of an item saved by an older version. A lost one is
 * dropped, to be fetched again (repairCovers in downloader.ts). Gives the item
 * as it is now, or undefined if it was removed meanwhile.
 */
async function moveCoverOut(old: OfflineItem): Promise<OfflineItem | undefined> {
  const data = await oldCoverBytes(old.cover!)
  const db = await openDb()
  const tx = begin(db, [ITEMS, PIECES], 'readwrite')
  const done = finished(tx)
  done.catch(() => {}) // reported by the await below
  // Read again: it may have changed, or been moved already, while the picture was read
  let item = await result(tx.objectStore(ITEMS).get(old.key)) as OfflineItem | undefined
  if (item?.cover) {
    const { cover, ...rest } = item
    item = { ...rest, hasCover: data !== null }
    if (data) {
      const stored: StoredCover = { key: old.key, index: COVER_INDEX, data, type: cover.type }
      tx.objectStore(PIECES).put(stored)
    }
    tx.objectStore(ITEMS).put(item)
  }
  await done
  return item
}

export async function putItem(item: OfflineItem): Promise<void> {
  const db = await openDb()
  const tx = begin(db, ITEMS, 'readwrite')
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
    const tx = begin(db, [ITEMS, PIECES], 'readwrite')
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
  const pieces = await result(begin(db, PIECES).objectStore(PIECES).getAll(piecesOf(item.key))) as Piece[]
  return new Blob(pieces.sort((a, b) => a.index - b.index).map(p => p.data), { type: item.mimeType || undefined })
}

/** Same, but a phone too full to move the cover still gets its list */
async function withoutOldCover(old: OfflineItem): Promise<OfflineItem | undefined> {
  try {
    return await moveCoverOut(old)
  } catch {
    const { cover: _, ...rest } = old
    return { ...rest, hasCover: false }
  }
}

/** Forgets a file's pieces (to start it again; its cover stays) and saves the item as given */
export async function resetItem(item: OfflineItem): Promise<void> {
  const db = await openDb()
  const tx = begin(db, [ITEMS, PIECES], 'readwrite')
  tx.objectStore(PIECES).delete(piecesOf(item.key))
  tx.objectStore(ITEMS).put(item)
  await finished(tx)
}

/** Removes a saved song or video from the phone */
export async function deleteItem(key: string): Promise<void> {
  const db = await openDb()
  const tx = begin(db, [ITEMS, PIECES], 'readwrite')
  tx.objectStore(PIECES).delete(piecesOf(key))
  tx.objectStore(PIECES).delete([key, COVER_INDEX])
  tx.objectStore(ITEMS).delete(key)
  await finished(tx)
}

export async function listLists(owner: number): Promise<OfflineList[]> {
  const db = await openDb()
  const lists = await result(begin(db, LISTS).objectStore(LISTS).index('owner').getAll(owner)) as OfflineList[]
  return lists.sort((a, b) => a.addedAt - b.addedAt)
}

export async function putList(list: OfflineList): Promise<void> {
  const db = await openDb()
  const tx = begin(db, LISTS, 'readwrite')
  tx.objectStore(LISTS).put(list)
  await finished(tx)
}

export async function deleteList(key: string): Promise<void> {
  const db = await openDb()
  const tx = begin(db, LISTS, 'readwrite')
  tx.objectStore(LISTS).delete(key)
  await finished(tx)
}

/** Tests only: start from an empty database */
export async function resetDatabaseForTests(): Promise<void> {
  if (opening) (await opening).close()
  opening = null
  current = null
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DB_NAME)
    request.onsuccess = () => resolve()
    request.onerror = () => reject(request.error)
  })
}
