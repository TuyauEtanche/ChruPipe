import { describe, expect, it } from 'vitest'
import { filterEntries, listToPlay, sortEntries, viewPlaylist } from './playlistView'
import type { MusicPlaylistEntry } from '../../types'

const e = (itemId: number, title: string, artist: string): MusicPlaylistEntry => ({
  itemId,
  track: { id: `t${itemId}`, title, artist, duration: 100, thumbnailUrl: '' },
})

const LIST = [
  e(1, 'Zebra Song', 'Beta Band'),
  e(2, 'apple tree', 'alpha'),
  e(3, 'Mango', ''),
  e(4, 'Banana', 'Beta Band'),
  e(5, 'Apple Pie', 'Alpha'),
]
const ids = (l: MusicPlaylistEntry[]) => l.map(x => x.itemId)

describe('filterEntries', () => {
  it('matches title or artist, any case', () => {
    expect(ids(filterEntries(LIST, 'APPLE'))).toEqual([2, 5])
    expect(ids(filterEntries(LIST, 'beta'))).toEqual([1, 4])
  })
  it('needs every word, across title and artist', () => {
    expect(ids(filterEntries(LIST, 'zebra beta'))).toEqual([1])
    expect(ids(filterEntries(LIST, 'banana alpha'))).toEqual([])
  })
  it('blank text keeps the same list', () => {
    expect(filterEntries(LIST, '')).toBe(LIST)
    expect(filterEntries(LIST, '   ')).toBe(LIST)
  })
  it('an empty result is an empty list, and a song with no artist can still match by title', () => {
    expect(filterEntries(LIST, 'nothing here')).toEqual([])
    expect(ids(filterEntries(LIST, 'mango'))).toEqual([3])
  })
  it('never matches the word "undefined" for a missing artist', () => {
    const odd = [{ ...e(9, 'X', ''), track: { id: 'x', title: 'X', duration: 1, thumbnailUrl: '' } } as unknown as MusicPlaylistEntry]
    expect(filterEntries(odd, 'undefined')).toEqual([])
  })
})

describe('sortEntries', () => {
  it('order keeps the saved order (same list)', () => {
    expect(sortEntries(LIST, 'order')).toBe(LIST)
  })
  it('title is case-insensitive and ties keep playlist order', () => {
    expect(ids(sortEntries(LIST, 'title'))).toEqual([5, 2, 4, 3, 1]) // Apple Pie, apple tree, Banana, Mango, Zebra Song
  })
  it('artist groups songs, keeps playlist order inside a group, and puts no-artist last', () => {
    expect(ids(sortEntries(LIST, 'artist'))).toEqual([2, 5, 1, 4, 3])
  })
  it('equal titles keep their saved order', () => {
    const same = [e(1, 'Same', 'B'), e(2, 'same', 'A'), e(3, 'SAME', 'C')]
    expect(ids(sortEntries(same, 'title'))).toEqual([1, 2, 3])
  })
  it('does not change the list it is given, and numbers sort naturally', () => {
    const l = [e(1, 'Track 10', 'x'), e(2, 'Track 2', 'x')]
    const copy = [...l]
    expect(ids(sortEntries(l, 'title'))).toEqual([2, 1])
    expect(l).toEqual(copy)
  })
})

describe('viewPlaylist', () => {
  it('default view is the whole playlist, unchanged', () => {
    const v = viewPlaylist(LIST, '', 'order')
    expect(v.entries).toBe(LIST)
    expect(v.changed).toBe(false)
    expect(v.filtered).toBe(false)
  })
  it('filtering and sorting combine; switching sort keeps the filter; clearing restores everything', () => {
    expect(ids(viewPlaylist(LIST, 'alpha', 'title').entries)).toEqual([5, 2])
    expect(viewPlaylist(LIST, 'beta', 'artist').entries.map(x => x.itemId)).toEqual([1, 4])
    expect(viewPlaylist(LIST, 'beta', 'title').entries.map(x => x.itemId)).toEqual([4, 1])
    const cleared = viewPlaylist(LIST, '', 'order')
    expect(ids(cleared.entries)).toEqual([1, 2, 3, 4, 5])
  })
  it('a sort alone or a filter alone counts as changed', () => {
    expect(viewPlaylist(LIST, '', 'title').changed).toBe(true)
    expect(viewPlaylist(LIST, 'x', 'order')).toMatchObject({ changed: true, filtered: true })
  })
})

describe('listToPlay (header Play and Shuffle)', () => {
  const titles = (l: { title: string }[]) => l.map(t => t.title)
  it('plays the whole playlist in saved order when nothing is changed', () => {
    expect(titles(listToPlay(LIST, viewPlaylist(LIST, '', 'order')))).toEqual(['Zebra Song', 'apple tree', 'Mango', 'Banana', 'Apple Pie'])
  })
  it('plays the displayed list when searching or sorting', () => {
    expect(titles(listToPlay(LIST, viewPlaylist(LIST, 'apple', 'order')))).toEqual(['apple tree', 'Apple Pie'])
    expect(titles(listToPlay(LIST, viewPlaylist(LIST, '', 'title')))).toEqual(['Apple Pie', 'apple tree', 'Banana', 'Mango', 'Zebra Song'])
    expect(titles(listToPlay(LIST, viewPlaylist(LIST, 'beta', 'title')))).toEqual(['Banana', 'Zebra Song'])
  })
  it('gives nothing to play when a search has no matches', () => {
    expect(listToPlay(LIST, viewPlaylist(LIST, 'qqqq', 'order'))).toEqual([])
  })
  it('clearing the search goes back to the whole playlist', () => {
    expect(listToPlay(LIST, viewPlaylist(LIST, '', 'order'))).toHaveLength(5)
  })
  it('never changes the playlist or the entries it was given', () => {
    const copy = [...LIST]
    listToPlay(LIST, viewPlaylist(LIST, 'beta', 'artist'))
    expect(LIST).toEqual(copy)
  })
})
