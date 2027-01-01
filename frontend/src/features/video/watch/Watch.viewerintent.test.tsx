// @vitest-environment jsdom
/** Each of the viewer's own play, pause and seek on the watch page goes to a registered handler (#323) */
import { VIDEO_A, fire, open, play, server, setupWatchHarness, video, page } from './watchHarness'
import { act } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { onViewerIntent, type ViewerHandler } from '../../../utils/viewerIntent'
import { holdLockScreen } from '../../../player/lockScreen'

setupWatchHarness()
const handler = { play: vi.fn(), pause: vi.fn(), seek: vi.fn() } satisfies ViewerHandler

const key = async (name: string) => act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: name })) })

beforeEach(() => {
  vi.clearAllMocks()
  return onViewerIntent(handler)
})

describe('with a handler', () => {
  it('gets the keys, and the player is left alone', async () => {
    await open()
    await fire('loadedmetadata')
    play.mockClear()
    const before = video().currentTime
    await key('k')
    await key('ArrowRight')
    expect(handler.play).toHaveBeenCalledWith(video())
    expect(handler.seek).toHaveBeenCalledWith(video(), before + 5)
    expect(play).not.toHaveBeenCalled()
    expect(video().currentTime).toBe(before)
  })

  it('gets a chapter: a seek, then a play', async () => {
    server.streams[VIDEO_A].chapters = [{ title: 'Start', start: 0 }, { title: 'Middle', start: 60 }]
    await open()
    await fire('loadedmetadata')
    const toggle = [...page().querySelectorAll('button[aria-expanded]')].find(b => b.textContent?.startsWith('Chapters'))!
    await act(async () => (toggle as HTMLButtonElement).click())
    const chapter = [...page().querySelectorAll('li button')].find(b => b.textContent?.includes('Middle'))!
    await act(async () => (chapter as HTMLButtonElement).click())
    expect(handler.seek).toHaveBeenCalledWith(video(), 60)
    expect(handler.play).toHaveBeenCalledWith(video())
  })

  it('gets the lock screen\'s buttons', async () => {
    const actions: Record<string, ((details: { seekTime?: number }) => void) | null> = {}
    vi.stubGlobal('navigator', {
      ...navigator, userAgent: navigator.userAgent,
      mediaSession: { setActionHandler: (name: string, run: never) => { actions[name] = run }, setPositionState: () => {} },
    })
    vi.stubGlobal('MediaMetadata', class {})
    const element = { currentTime: 40, duration: 600, playbackRate: 1 } as HTMLMediaElement
    holdLockScreen(element, { title: 't', artist: 'a', artworkUrl: '', duration: 600, live: false })
    actions.play!({})
    actions.pause!({})
    actions.seekto!({ seekTime: 90 })
    actions.seekforward!({})
    expect(handler.play).toHaveBeenCalledWith(element)
    expect(handler.pause).toHaveBeenCalledWith(element)
    expect(handler.seek.mock.calls.map(call => call[1])).toEqual([90, 50])
    expect(element.currentTime).toBe(40)
  })
})
