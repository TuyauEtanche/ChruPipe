import { describe, expect, it } from 'vitest'
import { pickUpNext, toConnectVideo } from './queue'
import type { VideoModel } from '../../../types'

const v = (id: string, over: Partial<VideoModel> = {}): VideoModel => ({
  id, title: `T ${id}`, uploader: 'U', uploaderUrl: '', duration: 100, viewCount: 0, uploadDate: '',
  thumbnailUrl: '', url: `https://www.youtube.com/watch?v=${id}`, service: 'youtube', ...over,
} as VideoModel)
const q = (...ids: string[]) => ids.map((id, i) => ({ id: i + 1, video: toConnectVideo(v(id)) }))
const base = { currentId: 'now', autoplay: true, hideShorts: true, isWatched: () => false }

describe('what plays next', () => {
  it('takes the queue first', () => {
    expect(pickUpNext(q('a', 'b'), [v('r')], base)).toMatchObject({ fromQueue: true, video: { videoId: 'a' } })
    // The video that's playing isn't "next" even if it's still queued
    expect(pickUpNext(q('now', 'b'), [], base)?.video.videoId).toBe('b')
  })

  it('then a related video, skipping watched videos, hidden Shorts, live streams and this one', () => {
    const related = [v('now'), v('short', { isShort: true }), v('live', { duration: -1 }), v('seen'), v('good')]
    const next = pickUpNext([], related, { ...base, isWatched: id => id === 'seen' })
    expect(next).toMatchObject({ fromQueue: false, video: { videoId: 'good' } })
    expect(pickUpNext([], [v('short', { isShort: true })], { ...base, hideShorts: false })?.video.videoId).toBe('short')
  })

  it('plays the next playlist item after the queue and before autoplay, even with autoplay off', () => {
    const playlistNext = { video: toConnectVideo(v('p2')), index: 1 }
    expect(pickUpNext([], [v('r')], { ...base, playlistNext })).toMatchObject({ fromQueue: false, playlistIndex: 1, video: { videoId: 'p2' } })
    expect(pickUpNext([], [v('r')], { ...base, autoplay: false, playlistNext })?.video.videoId).toBe('p2')
    expect(pickUpNext(q('a'), [], { ...base, playlistNext })?.video.videoId).toBe('a')
  })

  it('falls back to normal autoplay at the end of the playlist', () => {
    expect(pickUpNext([], [v('r')], { ...base, playlistNext: null })?.video.videoId).toBe('r')
  })

  it('stops after the queue when autoplay is off', () => {
    expect(pickUpNext([], [v('r')], { ...base, autoplay: false })).toBeNull()
    expect(pickUpNext(q('a'), [v('r')], { ...base, autoplay: false })?.video.videoId).toBe('a')
  })

  it('keeps links only for videos from other services', () => {
    expect(toConnectVideo(v('y')).url).toBe('')
    expect(toConnectVideo(v('s', { service: 'soundcloud', url: 'https://soundcloud.com/a/b' })).url).toBe('https://soundcloud.com/a/b')
  })
})

describe('autoplay and hidden videos', () => {
  it('never picks a hidden video, and leaves the queue alone', () => {
    const related = ['h', 'ok'].map(id => ({ id, title: id, uploader: 'U', thumbnailUrl: '', duration: 60, url: '', service: 'youtube' })) as never
    const options = { currentId: 'x', autoplay: true, hideShorts: false, isWatched: () => false, hidden: new Set(['h']) }
    expect(pickUpNext([], related, options)?.video.videoId).toBe('ok')
    const queued = [{ id: 1, video: { videoId: 'h' } }] as never
    expect(pickUpNext(queued, related, options)?.video.videoId).toBe('h')
  })
})
