import { describe, expect, it } from 'vitest'
import type { FollowedArtist, MusicTrack } from '../../types'
import {
  artistIdOf, artistPath, isChannelId, isFollowing, isSaved, listIdOf, songCount, withLike,
} from './library'

const channel = 'UCuAXFkgsw1L7xaCfnd5JJOw'
const track = (id: string): MusicTrack => ({ id, title: id, artist: 'A', duration: 1, thumbnailUrl: '' })

describe('music library helpers', () => {
  it('finds the channel id in artist links only', () => {
    expect(artistIdOf(`https://www.youtube.com/channel/${channel}`)).toBe(channel)
    expect(artistIdOf(`https://music.youtube.com/channel/${channel}?si=1`)).toBe(channel)
    expect(artistIdOf(`https://evil.example/channel/${channel}`)).toBeNull()
    expect(artistIdOf(`https://www.youtube.com.evil.example/channel/${channel}`)).toBeNull()
    expect(artistIdOf('https://www.youtube.com/@someone')).toBeNull()
    expect(artistIdOf(undefined)).toBeNull()
    expect(isChannelId(channel)).toBe(true)
    expect(isChannelId('UC/../x')).toBe(false)
  })

  it('goes to the artist page when it can, otherwise searches their name', () => {
    expect(artistPath({ artist: 'Rick Astley', artistUrl: `https://www.youtube.com/channel/${channel}` }))
      .toBe(`/music/artist/${channel}`)
    expect(artistPath({ name: 'Rick Astley', url: `https://music.youtube.com/channel/${channel}` }))
      .toBe(`/music/artist/${channel}`)
    expect(artistPath({ artist: 'AC/DC & Co', artistUrl: '' })).toBe('/music/search?type=songs&q=AC%2FDC%20%26%20Co')
  })

  it('knows followed artists by channel or by name', () => {
    const followed: FollowedArtist[] = [{ channelId: channel, name: 'Rick Astley', url: '', thumbnailUrl: '', followedAt: 1 }]
    expect(isFollowing(followed, channel)).toBe(true)
    expect(isFollowing(followed, 'UCxxxxxxxxxxxxxxxxxxxxxx', ' rick astley ')).toBe(true)
    expect(isFollowing(followed, 'UCxxxxxxxxxxxxxxxxxxxxxx', 'Someone')).toBe(false)
    expect(isFollowing(followed, 'UCxxxxxxxxxxxxxxxxxxxxxx')).toBe(false)
  })

  it('matches saved albums by their playlist id', () => {
    const saved = [{ kind: 'album' as const, title: 'X', subtitle: '', url: 'https://music.youtube.com/playlist?list=OLAK5uy_abc', thumbnailUrl: '', trackCount: 3 }]
    expect(listIdOf('https://www.youtube.com/watch?v=x&list=OLAK5uy_abc&index=2')).toBe('OLAK5uy_abc')
    expect(isSaved(saved, 'https://www.youtube.com/playlist?list=OLAK5uy_abc')).toBe(true)
    expect(isSaved(saved, 'https://www.youtube.com/playlist?list=PLother')).toBe(false)
    expect(isSaved(saved, 'https://www.youtube.com/watch?v=x')).toBe(false)
  })

  it('puts a newly liked song first, once', () => {
    const likes = [track('a'), track('b')]
    expect(withLike(likes, track('b'), true).map(t => t.id)).toEqual(['b', 'a'])
    expect(withLike(likes, track('c'), true).map(t => t.id)).toEqual(['c', 'a', 'b'])
    expect(withLike(likes, track('a'), false).map(t => t.id)).toEqual(['b'])
    expect(songCount(1)).toBe('1 song')
    expect(songCount(0)).toBe('0 songs')
  })
})
