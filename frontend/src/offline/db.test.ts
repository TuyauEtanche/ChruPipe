import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  deleteItem, deleteList, getItem, listItems, listLists, putItem, putList, readFile, resetDatabaseForTests, resetItem, savePiece,
} from './db'
import { listKey, offlineKey, type OfflineItem, type OfflineList } from './types'

function item(owner: number, id: string, addedAt = 1): OfflineItem {
  return {
    key: offlineKey(owner, 'song', id), kind: 'song', id, owner, title: id, artist: 'A', duration: 10,
    thumbnailUrl: '', status: 'downloading', bytes: 0, total: 6, pieces: 0, mimeType: 'audio/mp4',
    addedAt, attempts: 0,
  }
}

describe('saved files on the phone', () => {
  beforeEach(async () => { await resetDatabaseForTests() })

  it('keeps a file in pieces and gives it back whole, in order', async () => {
    let song = item(1, 'a')
    song = await savePiece(song, new Blob(['abc']))
    song = await savePiece(song, new Blob(['def']))
    expect(song.pieces).toBe(2)
    expect(song.bytes).toBe(6)
    // Progress is stored with the piece
    expect((await getItem(song.key))?.bytes).toBe(6)

    const file = await readFile(song)
    expect(file.type).toBe('audio/mp4')
    expect(await file.text()).toBe('abcdef')
  })

  it("lists each profile's own downloads, oldest first", async () => {
    await putItem(item(1, 'b', 2))
    await putItem(item(1, 'a', 1))
    await putItem(item(2, 'c', 0))
    expect((await listItems(1)).map(i => i.id)).toEqual(['a', 'b'])
    expect((await listItems(2)).map(i => i.id)).toEqual(['c'])
  })

  it('removing a download removes its pieces, and only its own', async () => {
    const a = await savePiece(item(1, 'a'), new Blob(['aaa']))
    const b = await savePiece(item(1, 'b'), new Blob(['bbb']))
    await deleteItem(a.key)
    expect(await getItem(a.key)).toBeUndefined()
    expect(await (await readFile(a)).text()).toBe('')
    expect(await (await readFile(b)).text()).toBe('bbb')
  })

  it('starting over forgets the pieces', async () => {
    const a = await savePiece(item(1, 'a'), new Blob(['aaa']))
    await resetItem({ ...a, bytes: 0, pieces: 0, status: 'queued' })
    expect(await (await readFile(a)).text()).toBe('')
    expect((await getItem(a.key))?.status).toBe('queued')
  })

  it("keeps plain bytes where the browser can't store files (Safari private windows)", async () => {
    const put = IDBObjectStore.prototype.put
    const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
      if ((value as { data?: unknown })?.data instanceof Blob) throw new DOMException('Blobs not supported', 'DataCloneError')
      return put.call(this, value, key)
    })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      let song = item(1, 'p')
      song = await savePiece(song, new Blob(['abc']))
      song = await savePiece(song, new Blob(['def']))
      expect(song.bytes).toBe(6)
      expect(await (await readFile(song)).text()).toBe('abcdef')
    } finally {
      spy.mockRestore()
    }
  })
})

function list(owner: number, id: string, addedAt = 1): OfflineList {
  return { key: listKey(owner, id), owner, id, label: 'Playlist', title: id, trackIds: ['a', 'b'], addedAt }
}

describe('saved albums and playlists on the phone', () => {
  beforeEach(async () => { await resetDatabaseForTests() })

  it("keeps each profile's own lists, oldest first, and forgets removed ones", async () => {
    await putList(list(1, '/music/playlist/2', 2))
    await putList(list(1, '/music/album?id=x', 1))
    await putList(list(2, '/music/playlist/9'))
    expect((await listLists(1)).map(l => l.id)).toEqual(['/music/album?id=x', '/music/playlist/2'])
    expect((await listLists(2)).map(l => l.id)).toEqual(['/music/playlist/9'])

    await deleteList(listKey(1, '/music/album?id=x'))
    expect((await listLists(1)).map(l => l.id)).toEqual(['/music/playlist/2'])
  })

  it('keeps songs saved before lists existed (database upgrade)', async () => {
    // The database as version 2.13 left it: no lists yet
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('chrupipe-offline', 1)
      request.onupgradeneeded = () => {
        const db = request.result
        db.createObjectStore('items', { keyPath: 'key' }).createIndex('owner', 'owner')
        db.createObjectStore('pieces', { keyPath: ['key', 'index'] })
      }
      request.onsuccess = () => {
        const db = request.result
        const tx = db.transaction('items', 'readwrite')
        tx.objectStore('items').put(item(1, 'old'))
        tx.oncomplete = () => { db.close(); resolve() }
        tx.onerror = () => reject(tx.error)
      }
      request.onerror = () => reject(request.error)
    })

    expect((await listItems(1)).map(i => i.id)).toEqual(['old'])
    expect(await listLists(1)).toEqual([])
    await putList(list(1, '/music/playlist/2'))
    expect(await listLists(1)).toHaveLength(1)
  })
})
