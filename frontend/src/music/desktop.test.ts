import { describe, expect, it } from 'vitest'
import { clampVolume, libraryItems, nextPanel } from './desktop'
import type { FollowedArtist, MusicCollection, MusicPlaylistSummary } from '../types'

const playlist: MusicPlaylistSummary = { id: 4, name: 'Road trip', trackCount: 12, covers: ['a.jpg'], updatedAt: 1 }
const artist: FollowedArtist = { channelId: 'UCabcdefghijklmnopqrstuv', name: 'Neon Coast', url: 'https://www.youtube.com/channel/UCabcdefghijklmnopqrstuv', thumbnailUrl: 'n.jpg', followedAt: 1 }
const album: MusicCollection = { kind: 'album', title: 'Afterglow', subtitle: 'Neon Coast', url: 'https://music.youtube.com/playlist?list=OLAK5uy_x', thumbnailUrl: 'c.jpg', trackCount: 9 }
const mix: MusicCollection = { ...album, kind: 'playlist', title: 'Chill mix', subtitle: '', url: 'https://music.youtube.com/playlist?list=PLmix' }
const src = { likedCount: 3, savedSongCount: 2, playlists: [playlist], artists: [artist], saved: [album, mix] }

describe('Your Library panel', () => {
  it('pins Liked songs and On this device at the top, then playlists, saved lists and artists', () => {
    const items = libraryItems(src, 'all')
    expect(items.map(i => i.title)).toEqual(['Liked songs', 'On this device', 'Road trip', 'Afterglow', 'Chill mix', 'Neon Coast'])
    expect(items[0]).toMatchObject({ to: '/music/liked', subtitle: 'Playlist · 3 songs' })
    expect(items[1]).toMatchObject({ to: '/offline', subtitle: 'Downloaded · 2 songs' })
    expect(items[2].to).toBe('/music/playlist/4')
    expect(items[5]).toMatchObject({ kind: 'artist', to: '/music/artist/UCabcdefghijklmnopqrstuv' })
  })
  it('filters by playlists, artists or albums', () => {
    expect(libraryItems(src, 'playlists').map(i => i.title)).toEqual(['Liked songs', 'Road trip', 'Chill mix'])
    expect(libraryItems(src, 'artists').map(i => i.title)).toEqual(['Neon Coast'])
    expect(libraryItems(src, 'albums').map(i => i.title)).toEqual(['Afterglow'])
  })
  it('says what kind each saved list is', () => {
    const items = libraryItems(src, 'all')
    expect(items.find(i => i.title === 'Afterglow')!.subtitle).toBe('Album · Neon Coast')
    expect(items.find(i => i.title === 'Chill mix')!.subtitle).toBe('Playlist')
  })
})

describe('player bar', () => {
  it('pressing Queue again closes the panel; another view switches to it', () => {
    expect(nextPanel('playing', 'queue')).toBe('queue')
    expect(nextPanel('queue', 'queue')).toBe('hidden')
    expect(nextPanel('hidden', 'playing')).toBe('playing')
    expect(nextPanel('queue', 'hidden')).toBe('hidden')
  })
  it('keeps the volume between silent and full', () => {
    expect(clampVolume(0.4)).toBe(0.4)
    expect(clampVolume(-1)).toBe(0)
    expect(clampVolume(3)).toBe(1)
    expect(clampVolume(NaN)).toBe(1)
  })
})

describe('clicking the cover in the player bar', () => {
  it('shows the song in the panel on wide screens, full screen otherwise', async () => {
    const { coverClickOpens } = await import('./desktop')
    expect(coverClickOpens(true)).toBe('panel')
    expect(coverClickOpens(false)).toBe('fullScreen')
  })
})
