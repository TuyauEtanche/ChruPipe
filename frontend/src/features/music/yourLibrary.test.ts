import { describe, expect, it } from 'vitest'
import {
  downloadingLine, emptyLibraryHint, libraryItems, libraryPageOf, rememberOpened,
} from './yourLibrary'
import { searchLibrary, sortLibrary } from '../../components/library/libraryItems'
import type { FollowedArtist, MusicCollection, MusicPlaylistSummary } from '../../types'
import type { PodcastSubscription } from '../podcast/types'

const playlist: MusicPlaylistSummary = { id: 4, name: 'Road trip', trackCount: 12, covers: ['a.jpg'], updatedAt: 300 }
const artist: FollowedArtist = { channelId: 'UCabcdefghijklmnopqrstuv', name: 'Neon Coast', url: 'https://www.youtube.com/channel/UCabcdefghijklmnopqrstuv', thumbnailUrl: 'n.jpg', followedAt: 100 }
const album: MusicCollection = { kind: 'album', title: 'Afterglow', subtitle: 'Neon Coast', url: 'https://music.youtube.com/playlist?list=OLAK5uy_x', thumbnailUrl: 'c.jpg', trackCount: 9, savedAt: 200 }
const mix: MusicCollection = { ...album, kind: 'playlist', title: 'chill mix', subtitle: '', url: 'https://music.youtube.com/playlist?list=PLmix', savedAt: 50 }
const src = { likedCount: 3, savedSongCount: 2, playlists: [playlist], artists: [artist], saved: [album, mix] }
const titles = (items: { title: string }[]) => items.map(i => i.title)

describe('Your Library: what is in it', () => {
  it('has Liked songs and On this device, your playlists, saved lists and artists', () => {
    const items = libraryItems(src, 'all')
    expect(titles(items)).toEqual(['Liked songs', 'On this device', 'Road trip', 'Afterglow', 'chill mix', 'Neon Coast'])
    expect(items[0]).toMatchObject({ to: '/music/liked', subtitle: 'Playlist · 3 songs', pinned: true })
    expect(items[1]).toMatchObject({ to: '/offline', subtitle: 'Downloaded · 2 songs', pinned: true, download: 'done' })
    expect(items[2].to).toBe('/music/playlist/4')
    expect(items[5]).toMatchObject({ kind: 'artist', to: '/music/artist/UCabcdefghijklmnopqrstuv' })
  })
  it('says what kind each saved list is', () => {
    const items = libraryItems(src, 'all')
    expect(items.find(i => i.title === 'Afterglow')!.subtitle).toBe('Album · Neon Coast')
    expect(items.find(i => i.title === 'chill mix')!.subtitle).toBe('Playlist')
  })
  it('filters by playlists, artists, albums or downloaded', () => {
    expect(titles(libraryItems(src, 'playlists'))).toEqual(['Liked songs', 'Road trip', 'chill mix'])
    expect(titles(libraryItems(src, 'artists'))).toEqual(['Neon Coast'])
    expect(titles(libraryItems(src, 'albums'))).toEqual(['Afterglow'])
    const downloads = { '/music/playlist/4': { saved: 12, coming: 0 }, '/music/liked': { saved: 1, coming: 2 } }
    const down = libraryItems({ ...src, downloads }, 'downloaded')
    expect(titles(down)).toEqual(['Liked songs', 'On this device', 'Road trip'])
    expect(down.map(i => i.download)).toEqual(['coming', 'done', 'done'])
  })
  it('a list whose songs were all removed from the device is not downloaded', () => {
    const items = libraryItems({ ...src, downloads: { '/music/playlist/4': { saved: 0, coming: 0 } } }, 'downloaded')
    expect(titles(items)).toEqual(['On this device'])
  })
})

describe('Your Library: order', () => {
  const items = libraryItems(src, 'all')
  it('keeps Liked songs and On this device at the top', () => {
    for (const sort of ['recents', 'added', 'az'] as const) {
      expect(titles(sortLibrary(items, sort)).slice(0, 2)).toEqual(['Liked songs', 'On this device'])
    }
  })
  it('Recently added: newest first', () => {
    expect(titles(sortLibrary(items, 'added')).slice(2)).toEqual(['Road trip', 'Afterglow', 'Neon Coast', 'chill mix'])
  })
  it('Recents: also counts when you last opened it here', () => {
    const opened = { '/music/artist/UCabcdefghijklmnopqrstuv': 1000 }
    expect(titles(sortLibrary(items, 'recents', opened)).slice(2)).toEqual(['Neon Coast', 'Road trip', 'Afterglow', 'chill mix'])
  })
  it('Alphabetical ignores capitals', () => {
    expect(titles(sortLibrary(items, 'az')).slice(2)).toEqual(['Afterglow', 'chill mix', 'Neon Coast', 'Road trip'])
  })
  it('saved lists from an older server keep its newest-first order', () => {
    const old = libraryItems({ ...src, playlists: [], artists: [], saved: [{ ...mix, savedAt: undefined }, { ...album, savedAt: null }] }, 'all')
    expect(titles(sortLibrary(old, 'added')).slice(2)).toEqual(['chill mix', 'Afterglow'])
  })
})

describe('Your Library: search, recents and the downloading bar', () => {
  it('searches titles and subtitles', () => {
    const items = libraryItems(src, 'all')
    expect(titles(searchLibrary(items, '  NEON '))).toEqual(['Afterglow', 'Neon Coast'])
    expect(searchLibrary(items, '')).toHaveLength(items.length)
  })
  it('knows which pages are in your library', () => {
    expect(libraryPageOf('/music/playlist/4', '')).toBe('/music/playlist/4')
    expect(libraryPageOf('/music/artist/UCx', '')).toBe('/music/artist/UCx')
    expect(libraryPageOf('/music/collection', '?url=abc')).toBe('/music/collection?url=abc')
    expect(libraryPageOf('/music/liked', '')).toBe('/music/liked')
    expect(libraryPageOf('/music/search', '?q=x')).toBeNull()
    expect(libraryPageOf('/music', '')).toBeNull()
  })
  it('remembers the newest opened pages only', () => {
    let opened: Record<string, number> = {}
    for (let i = 0; i < 5; i++) opened = rememberOpened(opened, `/p${i}`, i, 3)
    expect(Object.keys(opened).sort()).toEqual(['/p2', '/p3', '/p4'])
  })
  it('says how far the downloads are', () => {
    expect(downloadingLine(0, 0)).toBeNull()
    expect(downloadingLine(0, 12)).toBe('Downloading 1 of 12')
    expect(downloadingLine(4, 8)).toBe('Downloading 5 of 12')
  })
  it('gives a hint when nothing matches', () => {
    expect(emptyLibraryHint('artists', false)).toMatch(/Follow/)
    expect(emptyLibraryHint('downloaded', false)).toMatch(/download/)
    expect(emptyLibraryHint('all', true)).toMatch(/Nothing/)
  })
})

describe('Your Library: podcasts', () => {
  const sub = (showId: number, publisher: string, subscribedAt: string): PodcastSubscription => ({
    showId, addedVia: 'search', subscribedAt,
    show: { id: showId, sourceType: 'youtube_playlist', sourceId: 'PL' + showId, title: `Show ${showId}`, publisher, publisherId: '', description: '', thumbnailUrl: `s${showId}.jpg`, flaggedPodcast: true },
    refresh: { status: 'ok', refreshing: false, queued: false },
  })
  const withPods = { ...src, podcasts: [sub(3, 'Acme Radio', '2026-01-02T00:00:00Z'), sub(5, '', '2026-02-01T00:00:00Z')] }
  it('lists followed shows as podcasts', () => {
    const pods = libraryItems(withPods, 'all').filter(i => i.kind === 'podcast')
    expect(pods).toHaveLength(2)
    expect(pods[0]).toMatchObject({
      title: 'Show 3', subtitle: 'Podcast · Acme Radio', to: '/music/podcast/3', covers: ['s3.jpg'],
      addedAt: Date.parse('2026-01-02T00:00:00Z'),
    })
    expect(pods[1].subtitle).toBe('Podcast')
  })
  it('the Podcasts filter keeps only them', () => {
    expect(titles(libraryItems(withPods, 'podcasts'))).toEqual(['Show 3', 'Show 5'])
    expect(libraryItems(src, 'podcasts')).toEqual([])
  })
  it('the Playlists filter leaves them out', () => {
    expect(titles(libraryItems(withPods, 'playlists'))).toEqual(['Liked songs', 'Road trip', 'chill mix'])
  })
  it('opening a show page counts as opening something in the library', () => {
    expect(libraryPageOf('/music/podcast/3', '')).toBe('/music/podcast/3')
  })
  it('hints at Follow when there are none', () => {
    expect(emptyLibraryHint('podcasts', false)).toBe('Search for a podcast and tap Follow.')
  })
})
