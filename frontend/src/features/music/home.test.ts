import { describe, expect, it } from 'vitest'
import { artistsToCheck, fromYourArtists, homeShow, quickTiles, radioSeeds, radioTitle, recentSongs } from './home'
import { sourceOf } from './playFrom'
import type { MusicArtistPage, MusicCollection, MusicTrack } from '../../types'
import type { LibraryItem } from '../../components/library/libraryItems'

const track = (id: string, artist: string): MusicTrack => ({ id, title: `Song ${id}`, artist, duration: 100, thumbnailUrl: '' })
const item = (key: string, kind: LibraryItem['kind']): LibraryItem =>
  ({ key, kind, title: key, subtitle: '', covers: [], to: `/${key}`, addedAt: 0, download: null, pinned: false })
const album = (url: string): MusicCollection => ({ kind: 'album', title: url, subtitle: '', url, thumbnailUrl: '', trackCount: 1 })
const page = (name: string, albums: MusicCollection[]): MusicArtistPage =>
  ({ channelId: name, name, url: '', thumbnailUrl: '', bannerUrl: '', subscriberCount: -1, topSongs: [], albums, videos: [] })

describe('Music Home', () => {
  it('takes the picked chip from the address', () => {
    expect(homeShow('')).toBe('all')
    expect(homeShow('?show=music')).toBe('music')
    expect(homeShow('?show=podcasts')).toBe('podcasts')
    expect(homeShow('?show=nonsense')).toBe('all')
  })
  it('quick tiles: up to 8, without On this device', () => {
    const items = [item('liked', 'liked'), item('device', 'device'), ...Array.from({ length: 10 }, (_, i) => item(`p${i}`, 'playlist'))]
    const tiles = quickTiles(items)
    expect(tiles).toHaveLength(8)
    expect(tiles[0].key).toBe('liked')
    expect(tiles.some(t => t.kind === 'device')).toBe(false)
  })
  it('recently played lists each song once', () => {
    expect(recentSongs([track('a', 'X'), track('b', 'Y'), track('a', 'X')]).map(t => t.id)).toEqual(['a', 'b'])
  })
  it('one radio per artist, named without " - Topic"', () => {
    const seeds = radioSeeds([track('a', 'Neon Coast - Topic'), track('b', 'neon coast - topic'), track('c', 'Mira Vale'), track('d', '')])
    expect(seeds.map(t => t.id)).toEqual(['a', 'c'])
    expect(radioTitle(seeds[0])).toBe('Neon Coast radio')
  })
  it('new from your artists takes turns between artists', () => {
    const pages = [page('A', [album('a1'), album('a2'), album('a3')]), page('B', [album('b1'), album('a1')])]
    expect(fromYourArtists(pages).map(c => c.url)).toEqual(['a1', 'b1', 'a2'])
  })
  it('checks the artists you followed most recently', () => {
    const followed = [{ id: 1, followedAt: 1 }, { id: 2, followedAt: 3 }, { id: 3, followedAt: 2 }]
    expect(artistsToCheck(followed, 2).map(a => a.id)).toEqual([2, 3])
  })
})

describe('play buttons', () => {
  it('know what each link plays', () => {
    expect(sourceOf('/music/liked')).toEqual({ kind: 'liked' })
    expect(sourceOf('/music/playlist/4')).toEqual({ kind: 'playlist', id: 4 })
    expect(sourceOf('/music/artist/UCabc')).toEqual({ kind: 'artist', channelId: 'UCabc' })
    const url = 'https://music.youtube.com/playlist?list=OLAK5uy_x'
    expect(sourceOf(`/music/collection?url=${encodeURIComponent(url)}`)).toEqual({ kind: 'collection', url })
    expect(sourceOf('/offline')).toBeNull()
    expect(sourceOf('/music/search?q=x')).toBeNull()
  })
})
