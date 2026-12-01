import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { deleteItem, getItem, listItems, putItem, readFile, resetDatabaseForTests, resetItem, savePiece } from './db'
import { offlineKey, type OfflineItem } from './types'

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
