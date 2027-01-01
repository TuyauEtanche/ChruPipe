import { afterEach, describe, expect, it, vi } from 'vitest'
import * as leader from './leader'
import { onViewerIntent, viewerPause, viewerPlay, viewerSeek } from './viewerIntent'

const media = () => ({ currentTime: 0 }) as HTMLMediaElement

afterEach(() => vi.restoreAllMocks())

describe('without a handler', () => {
  it('does what the caller did before', () => {
    const play = vi.spyOn(leader, 'startPlaying').mockResolvedValue()
    const stop = vi.spyOn(leader, 'stopPlaying').mockImplementation(() => {})
    const video = media()
    viewerPlay(video)
    viewerPause(video)
    viewerSeek(video, 12)
    expect(play).toHaveBeenCalledWith(video)
    expect(stop).toHaveBeenCalledWith(video, { meant: true })
    expect(video.currentTime).toBe(12)
  })

  it('plays the caller\'s own way when it has one', () => {
    const play = vi.spyOn(leader, 'startPlaying').mockResolvedValue()
    const otherwise = vi.fn()
    viewerPlay(media(), otherwise)
    expect(otherwise).toHaveBeenCalled()
    expect(play).not.toHaveBeenCalled()
  })
})

describe('with a handler', () => {
  it('hands everything to it and touches nothing', () => {
    const play = vi.spyOn(leader, 'startPlaying').mockResolvedValue()
    const handler = { play: vi.fn(), pause: vi.fn(), seek: vi.fn() }
    const undo = onViewerIntent(handler)
    const video = media()
    const otherwise = vi.fn()
    viewerPlay(video, otherwise)
    viewerPause(video)
    viewerSeek(video, 30)
    expect(handler.play).toHaveBeenCalledWith(video)
    expect(handler.pause).toHaveBeenCalledWith(video)
    expect(handler.seek).toHaveBeenCalledWith(video, 30)
    expect([otherwise, play].map(f => f.mock.calls.length)).toEqual([0, 0])
    expect(video.currentTime).toBe(0)
    undo()
    viewerSeek(video, 30)
    expect(video.currentTime).toBe(30)
  })
})
