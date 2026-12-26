// @vitest-environment jsdom
// The lock screen's buttons and time belong to what is playing, not to the last song in the queue (#258)
import {
  VIDEO_A, VIDEO_B, anotherDeviceIsActive, click, fire, goTo, manifestParsed, open, play, playTo, server, settle,
  setupWatchHarness, source, streamFor, unmount, video,
} from './watchHarness'
import { act } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// The song plays from a saved copy, so nothing has to be looked up
vi.mock('../../../offline/files', async original => ({
  ...await original<typeof import('../../../offline/files')>(),
  savedSongFile: vi.fn(async () => ({ url: 'blob:saved', duration: 200 })),
}))

import { initMusicPlayer, toggle } from '../../../player/player'
import { useMusicStore } from '../../../player/useMusicStore'

setupWatchHarness()

type Handler = (details: { action: string; seekTime?: number; seekOffset?: number }) => void
const handlers = new Map<string, Handler>()
interface Position { duration: number; position: number; playbackRate: number }
const session = {
  metadata: null as null | { title: string; artist: string },
  position: undefined as undefined | Position,
  setActionHandler: (action: string, handler: Handler | null) => { if (handler) handlers.set(action, handler); else handlers.delete(action) },
  setPositionState: (state?: Position) => { session.position = state },
}
Object.defineProperty(navigator, 'mediaSession', { configurable: true, value: session })
initMusicPlayer()

/** A lock screen button. Without a handler the browser moves the playing element itself, so nothing is called. */
async function press(action: string, details: object = {}) {
  await act(async () => { handlers.get(action)?.({ action, ...details }) })
  await settle()
}
const song = { id: 'song', title: 'Old song', artist: 'Singer', duration: 200, thumbnailUrl: '', kind: 'music' as const }

beforeEach(() => {
  vi.stubGlobal('MediaMetadata', class { constructor(init: object) { Object.assign(this, init) } })
  handlers.clear()
  session.metadata = null
  session.position = undefined
  useMusicStore.setState({ queue: [song], index: 0, resumeAt: 12, position: 12 })
  server.streams[VIDEO_A] = streamFor(VIDEO_A, { audioStreams: [source('https://media/audio', '128', { format: 'M4A' })] })
})

async function openPlaying() {
  await open()
  await manifestParsed()
  await fire('loadedmetadata')
}

describe('the lock screen while a video plays', () => {
  it.each([['the video', false], ['Audio only', true]])('moves %s, not the song left in the queue', async (_, audioOnly) => {
    await openPlaying()
    if (audioOnly) {
      await click('Background audio only')
      await fire('loadedmetadata')
      await act(async () => { await video().play() })
    }
    expect(session.metadata).toMatchObject({ title: `Title ${VIDEO_A}`, artist: 'Uploader' })

    await playTo(7)
    await press('seekto', { seekTime: 60 })
    expect(video().currentTime).toBe(60)
    await fire('seeked')
    expect(session.position).toEqual({ duration: 100, position: 60, playbackRate: 1 })

    await press('seekforward')
    expect(video().currentTime).toBe(70)
    await press('seekbackward', { seekOffset: 30 })
    expect(video().currentTime).toBe(40)
    await press('seekforward', { seekOffset: 500 })
    expect(video().currentTime).toBe(100)

    await press('pause')
    expect(video().paused).toBe(true)
    await press('play')
    expect(video().paused).toBe(false)
    expect(useMusicStore.getState()).toMatchObject({ resumeAt: 12, position: 12, playing: false })
  })

  it('shows the next video once that one plays', async () => {
    await openPlaying()
    await goTo(`/watch/${VIDEO_B}`)
    await manifestParsed()
    expect(session.metadata?.title).toBe(`Title ${VIDEO_B}`)
    await press('seekto', { seekTime: 30 })
    expect(video().currentTime).toBe(30)
  })

  it('offers no skipping in a live stream', async () => {
    server.streams[VIDEO_A] = streamFor(VIDEO_A, { isLive: true })
    await openPlaying()
    expect([...handlers.keys()].sort()).toEqual(['pause', 'play'])
    expect(session.position).toBeUndefined()
  })
})

describe('the lock screen after the video', () => {
  it('goes to the song when it plays, and back to the video', async () => {
    await openPlaying()
    await act(async () => { toggle(true) })
    await settle()
    expect(video().paused).toBe(true)
    expect(session.metadata?.title).toBe('Old song')
    expect(handlers.has('nexttrack')).toBe(true)
    const at = video().currentTime
    await press('seekto', { seekTime: 50 })
    expect(video().currentTime).toBe(at)

    await act(async () => { await video().play() })
    await settle()
    expect(session.metadata?.title).toBe(`Title ${VIDEO_A}`)
    expect(handlers.has('nexttrack')).toBe(false)
    await press('seekto', { seekTime: 33 })
    expect(video().currentTime).toBe(33)

    // The song is still loaded, so leaving the page gives it its buttons back
    await unmount()
    expect(session.metadata?.title).toBe('Old song')
    expect(handlers.has('nexttrack')).toBe(true)
  })

  it('is let go when the video moves to another device', async () => {
    anotherDeviceIsActive({ activeDeviceId: 'this-device' })
    await openPlaying()
    expect(session.metadata?.title).toBe(`Title ${VIDEO_A}`)
    await act(async () => { video().pause() })
    await act(async () => anotherDeviceIsActive({
      playback: { video: { videoId: VIDEO_A, title: 'T', thumbnailUrl: '', duration: 100 } },
    }))
    await settle()
    expect(session.metadata?.title).not.toBe(`Title ${VIDEO_A}`)
  })
})

/** The queue's song plays; its <audio> is what was started last */
async function playSong() {
  await act(async () => { toggle(true) })
  await settle()
  const audio = play.mock.contexts[play.mock.contexts.length - 1] as HTMLAudioElement
  expect(audio.tagName).toBe('AUDIO')
  return audio
}

describe('a video that starts during a song', () => {
  it('keeps its own position when the song\'s pause arrives late, as in a browser', async () => {
    await openPlaying()
    const audio = await playSong()
    audio.currentTime = 90
    await playTo(20)
    await act(async () => { await video().play() })
    await act(async () => { audio.dispatchEvent(new Event('pause')) })
    expect(session.position).toEqual({ duration: 100, position: 20, playbackRate: 1 })
  })

  it('on a page that does not describe it leaves the buttons to the browser, until the video is gone', async () => {
    await playSong()
    expect(handlers.has('nexttrack')).toBe(true)
    // As on the Archive and Downloads pages
    const other = document.body.appendChild(document.createElement('video'))
    await act(async () => { await other.play() })
    expect(handlers.size).toBe(0)
    expect(session.metadata).toBeNull()

    document.dispatchEvent(new Event('visibilitychange'))
    expect(handlers.size).toBe(0)
    other.remove()
    document.dispatchEvent(new Event('visibilitychange'))
    expect(session.metadata?.title).toBe('Old song')
    expect(handlers.has('nexttrack')).toBe(true)
  })
})
