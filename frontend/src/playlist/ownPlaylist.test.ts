import { describe, expect, it } from 'vitest'
import { ownPlaylistContext } from './ownPlaylist'
import { playlistNext, playlistWatchPath } from './playlistContext'

const row = (videoId: string, extra: { url?: string; duration?: number; thumbnailUrl?: string } = {}) =>
  ({ videoId, title: videoId, uploader: 'U', thumbnailUrl: 'https://i.ytimg.com/x.jpg', duration: 60, url: '', ...extra })

describe('Play all on your own playlist', () => {
  it('keeps the list order, including videos with no known length, and leaves out archive videos', () => {
    const ctx = ownPlaylistContext(5, 'Mine', [row('aaaaaaaaaaa'), row('wubby:a/b.mp4'), row('bbbbbbbbbbb', { duration: 0 })], false)
    expect(ctx.id).toBe('mine-5')
    expect(ctx.videos.map(v => v.videoId)).toEqual(['aaaaaaaaaaa', 'bbbbbbbbbbb'])
    expect(ctx.videos[0].url).toBe('')
    expect(playlistNext(ctx, 'aaaaaaaaaaa', 0)).toMatchObject({ index: 1 })
  })

  it('opens another site by its link and drops a picture the server would refuse', () => {
    const [video] = ownPlaylistContext(5, 'Mine', [row('https://soundcloud.com/a/b', { thumbnailUrl: '/api/thumb' })], false).videos
    expect(video.thumbnailUrl).toBe('')
    expect(playlistWatchPath(video, 'mine-5', 0)).toBe('/watch?url=https%3A%2F%2Fsoundcloud.com%2Fa%2Fb&list=mine-5&index=0')
  })

  it('shuffles once', () => {
    const ctx = ownPlaylistContext(5, 'Mine', [row('aaaaaaaaaaa'), row('bbbbbbbbbbb')], true, () => 0)
    expect(ctx.videos.map(v => v.videoId)).toEqual(['bbbbbbbbbbb', 'aaaaaaaaaaa'])
  })
})
