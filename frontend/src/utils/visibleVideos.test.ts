import { describe, expect, it } from 'vitest'
import type { VideoModel } from '../types'
import { pickUpNext } from '../features/video/queue/queue'
import { isVisible } from './visibleVideos'

const video = (id: string, extra: Partial<VideoModel> = {}): VideoModel => ({
  id, url: `https://www.youtube.com/watch?v=${id}`, title: id, uploader: 'c', uploaderUrl: '',
  duration: 60, viewCount: 0, isLive: false, uploadDate: '', thumbnailUrl: '', service: 'youtube', ...extra,
})

describe('members-only videos', () => {
  it('are removed only when the setting is on, and only when known to be members-only', () => {
    const on = { hideShorts: false, hideMembersOnly: true }
    expect(isVisible(video('a', { isMembersOnly: true }), on)).toBe(false)
    expect(isVisible(video('b', { isMembersOnly: false }), on)).toBe(true)
    expect(isVisible(video('c', { isMembersOnly: null }), on)).toBe(true)
    expect(isVisible(video('d'), on)).toBe(true)
    expect(isVisible(video('a', { isMembersOnly: true }), { ...on, hideMembersOnly: false })).toBe(true)
  })

  it('are skipped by autoplay', () => {
    const next = pickUpNext([], [video('m', { isMembersOnly: true }), video('ok')], {
      currentId: 'x', autoplay: true, hideShorts: true, hideMembersOnly: true, isWatched: () => false,
    })
    expect(next?.video.videoId).toBe('ok')
  })
})
