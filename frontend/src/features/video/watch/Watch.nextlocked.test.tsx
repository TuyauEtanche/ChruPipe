// @vitest-environment jsdom
// With the phone locked, the next video starts as sound when the current one ends (#245).
import {
  OTHER_DEVICE, VIDEO_A, VIDEO_B, VIDEO_C, click, currentAddress, fire, goTo, hls, inSafari, manifestParsed, open,
  hlsEvent, play, playTo, related, requests, server, setHidden, setMedia, settle, setupWatchHarness, streamFor, text, tick,
  unmount, video, videoEnds,
} from './watchHarness'
import { act } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '../../../store/useAppStore'
import { useConnectStore } from '../../../connect/useConnectStore'
import { useMusicStore } from '../../../player/useMusicStore'

setupWatchHarness()

type Handler = (details: { action: string }) => void
const handlers = new Map<string, Handler>()
const session = {
  metadata: null as null | { title: string },
  setActionHandler: (action: string, handler: Handler | null) => { if (handler) handlers.set(action, handler); else handlers.delete(action) },
  setPositionState: () => {},
}
Object.defineProperty(navigator, 'mediaSession', { configurable: true, value: session })

const soundOf = (id: string) => `/api/hls?url=${encodeURIComponent(`https://media/${id}/audio.m3u8`)}`
const MASTER = '#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="234",NAME="Default",URI="audio.m3u8"\n'
  + '#EXT-X-STREAM-INF:BANDWIDTH=1000,AUDIO="234"\nvideo.m3u8\n'
const sound = () => document.querySelector<HTMLAudioElement>('audio[data-video-sound]')!

beforeEach(() => {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  inSafari()
  vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(String(url).includes('skipSegments') ? '[]' : MASTER)))
  vi.stubGlobal('MediaMetadata', class { constructor(init: object) { Object.assign(this, init) } })
  handlers.clear()
  useMusicStore.setState({ playing: false })
  session.metadata = null
  sound()?.removeAttribute('src')
})

const queued = (...ids: string[]) => {
  server.queue = ids.map((videoId, i) => ({
    id: i + 1, video: { videoId, url: '', title: `Title ${videoId}`, uploader: 'Uploader', thumbnailUrl: '', duration: 100 },
  }))
}
const suggests = (id: string, ...others: string[]) => {
  server.streams[id] = streamFor(id, { relatedVideos: others.map(related) })
}
const asked = (id: string) => requests('GET', `/stream/${id}`).length
const saved = () => requests('POST', '/history').map(r => r.data as { videoId: string; watchedSeconds: number })
const page = () => currentAddress().slice(0, `/watch/${VIDEO_A}`.length)

/** The video plays, at 30 s of 100 */
async function watching(path?: string) {
  await open(path)
  await manifestParsed()
  await fire('loadedmetadata')
  await fire('playing')
  await playTo(30)
}
async function lock() {
  await act(async () => video().pause())
  await setHidden(true)
  await settle()
}
const unlock = async () => { await setHidden(false); await settle() }
/** The sound reaches its end. Returns what had happened before anything else could run. */
async function soundEnds() {
  setMedia(sound(), { currentTime: 100, paused: true, ended: true })
  play.mockClear()
  let atOnce: { src: string | null; played: boolean; videoPlayed: boolean } | null = null
  await act(async () => {
    sound().dispatchEvent(new Event('ended'))
    atOnce = {
      src: sound().getAttribute('src'),
      played: play.mock.contexts.includes(sound()),
      videoPlayed: play.mock.contexts.includes(video()),
    }
  })
  await settle()
  return atOnce!
}

describe('the next video with the phone locked', () => {
  it('starts as sound in the same event, and the page follows without playing the video', async () => {
    queued(VIDEO_B)
    await watching()
    await lock()
    const atOnce = await soundEnds()
    expect(atOnce).toEqual({ src: soundOf(VIDEO_B), played: true, videoPlayed: false })
    expect(page()).toBe(`/watch/${VIDEO_B}`)
    expect(sound().paused).toBe(false)
    expect(video().paused).toBe(true)
    expect(play.mock.contexts).not.toContain(video())
    expect(requests('DELETE', '/queue/1')).toHaveLength(1)
  })

  it('does the same with Audio only, where the video element ends', async () => {
    useAppStore.setState({ backgroundAudioMode: true })
    for (const id of [VIDEO_A, VIDEO_B]) {
      server.streams[id] = streamFor(id, { audioStreams: [{ url: `https://media/${id}/a`, quality: '128k', format: 'M4A', isVideoOnly: false, codec: 'mp4a' }] })
    }
    queued(VIDEO_B)
    await open()
    await fire('loadedmetadata')
    await fire('playing')
    await playTo(30)
    await setHidden(true)
    play.mockClear()
    let src: string | null = null
    setMedia(video(), { currentTime: 100, paused: true, ended: true })
    await act(async () => { video().dispatchEvent(new Event('ended')); src = sound().getAttribute('src') })
    await settle()
    expect(src).toBe(soundOf(VIDEO_B))
    expect(page()).toBe(`/watch/${VIDEO_B}`)
    expect(sound().paused).toBe(false)
    expect(play.mock.contexts).not.toContain(video())
    expect(video().paused).toBe(true)
    await unlock()
    expect(sound().paused).toBe(true)
    expect(video().paused).toBe(false)
    expect(video().getAttribute('src')).toBe(soundOf(VIDEO_B))
  })

  it('goes through the queue without unlocking', async () => {
    queued(VIDEO_B, VIDEO_C)
    server.streams.ddddddddddd = streamFor('ddddddddddd')
    await watching()
    await lock()
    await soundEnds()
    expect(page()).toBe(`/watch/${VIDEO_B}`)
    queued(VIDEO_C, 'ddddddddddd')
    await playSound(30)
    expect((await soundEnds()).src).toBe(soundOf(VIDEO_C))
    queued('ddddddddddd')
    await playSound(30)
    expect((await soundEnds()).src).toBe(soundOf('ddddddddddd'))
  })

  // The lock screen never shows a muted element, and otherwise shows the video that was tapped, as paused (#279)
  it.each([['', false], [' with Audio only', true]])('mutes the video through three in a row, and tells nobody%s', async (_, audioOnly) => {
    await act(async () => useConnectStore.setState({ enabled: true, connected: true, deviceId: 'this-device', activeDeviceId: 'this-device', devices: [OTHER_DEVICE] }))
    const fourth = 'ddddddddddd'
    for (const id of [VIDEO_A, VIDEO_B, VIDEO_C, fourth]) {
      server.streams[id] = streamFor(id, { audioStreams: [{ url: `https://media/${id}/a`, quality: '128k', format: 'M4A', isVideoOnly: false, codec: 'mp4a' }] })
    }
    useAppStore.setState({ backgroundAudioMode: audioOnly })
    queued(VIDEO_B, VIDEO_C, fourth)
    if (audioOnly) {
      await open()
      await fire('loadedmetadata')
      await fire('playing')
      await playTo(30)
      await setHidden(true)
      setMedia(video(), { currentTime: 100, paused: true, ended: true })
      await fire('ended')
    } else {
      await watching()
      await lock()
      await soundIsHeard()
      await playSound(31)
      expect(video().muted).toBe(true)
      await soundEnds()
    }
    for (const [id, left] of [[VIDEO_B, [VIDEO_C, fourth]], [VIDEO_C, [fourth]], [fourth, []]] as [string, string[]][]) {
      expect(page()).toBe(`/watch/${id}`)
      expect(sound().getAttribute('src')).toBe(soundOf(id))
      await soundIsHeard()
      expect(video().muted).toBe(true)
      expect(sound().muted).toBe(false)
      queued(...left)
      await playSound(30)
      await tick(5_000)
      if (left.length) await soundEnds()
    }
    await unlock()
    expect(video().muted).toBe(false)
    expect(video().paused).toBe(false)
    expect(sound().muted).toBe(true)
    await tick(5_000)
    const reports = JSON.stringify(server.sent.filter(r => r.url.includes('/connect/')).map(r => r.data))
    expect(reports).toContain('"muted":false')
    expect(reports).not.toContain('"muted":true')
  })

  it('looks the one after it up only once its own sound moves', async () => {
    queued(VIDEO_B, VIDEO_C)
    server.history = [{ id: 1, videoId: VIDEO_B, watchedSeconds: 40, duration: 100 } as never]
    await watching()
    await lock()
    await playSound(31)
    await soundEnds()
    queued(VIDEO_C)
    await soundIsHeard()
    await playSound(40)
    expect(asked(VIDEO_C)).toBe(0)
    await playSound(40.3)
    expect(asked(VIDEO_C)).toBe(1)
  })

  it('follows a playlist', async () => {
    const entry = (videoId: string) => ({ videoId, url: '', title: `Title ${videoId}`, uploader: 'Uploader', thumbnailUrl: '', duration: 100 })
    server.playlists.PL1 = { id: 'PL1', title: 'List', videos: [entry(VIDEO_A), entry(VIDEO_B)] }
    localStorage.setItem('playlist-context:PL1', JSON.stringify(server.playlists.PL1))
    await watching(`/watch/${VIDEO_A}?list=PL1&index=0`)
    await lock()
    await soundEnds()
    expect(page()).toBe(`/watch/${VIDEO_B}`)
  })

  it('follows autoplay, and with autoplay off and nothing queued starts nothing', async () => {
    suggests(VIDEO_A, VIDEO_B)
    await watching()
    await lock()
    await soundEnds()
    expect(currentAddress()).toContain('/watch')
    expect(sound().getAttribute('src')).toBe(soundOf(VIDEO_B))

    await unmount()
    useAppStore.setState({ autoplay: false })
    await watching()
    await lock()
    expect((await soundEnds()).played).toBe(false)
    expect(page()).toBe(`/watch/${VIDEO_A}`)
  })

  it('saves the ended video whole and starts the next one at its own saved position', async () => {
    queued(VIDEO_B)
    server.history = [{ id: 1, videoId: VIDEO_B, watchedSeconds: 40, duration: 100 } as never]
    await watching()
    await lock()
    server.sent.length = 0
    await soundEnds()
    expect(saved().filter(s => s.videoId === VIDEO_A).map(s => s.watchedSeconds)).toContain(100)
    expect(saved().filter(s => s.videoId === VIDEO_B && s.watchedSeconds >= 0).every(s => s.watchedSeconds === 40)).toBe(true)
    expect(sound().currentTime).toBe(40)
    await playSound(55)
    expect(sound().currentTime).toBe(55)
  })

  it('downloads no picture until the return, then continues at the sound\'s position', async () => {
    queued(VIDEO_B)
    await watching()
    await lock()
    await soundEnds()
    const next = hls()
    expect(next.options.autoStartLoad).toBe(false)
    expect(next.startLoad).not.toHaveBeenCalled()
    await playSound(25)
    await unlock()
    expect(next.startLoad).toHaveBeenCalledWith(25)
    expect(next.config.startPosition).toBe(25)
    expect(video().currentTime).toBe(25)
    expect(video().paused).toBe(false)
    expect(sound().paused).toBe(true)
  })

  it('stays paused when it was paused from the lock screen', async () => {
    queued(VIDEO_B)
    await watching()
    await lock()
    await soundEnds()
    await playSound(25)
    await act(async () => { handlers.get('pause')!({ action: 'pause' }) })
    await settle()
    await unlock()
    await manifestParsed()
    expect(video().paused).toBe(true)
  })

  it('takes the new pick when the queue changes, whatever a late answer says', async () => {
    queued(VIDEO_B)
    server.hold.add(`/stream/${VIDEO_B}`)
    await watching()
    await lock()
    queued(VIDEO_C)
    await act(async () => { await (await import('./watchHarness')).queryClient.invalidateQueries({ queryKey: ['queue'] }) })
    await settle()
    await server.release(`/stream/${VIDEO_B}`)
    await playSound(31)
    expect((await soundEnds()).src).toBe(soundOf(VIDEO_C))
  })

  it('passes over an unavailable suggestion, and says so on return', async () => {
    suggests(VIDEO_A, VIDEO_B, VIDEO_C)
    server.fail[`GET /stream/${VIDEO_B}`] = { status: 404, data: { error: 'video_unavailable', message: 'Gone' } }
    await watching()
    await lock()
    expect((await soundEnds()).src).toBe(soundOf(VIDEO_C))
    await unlock()
    expect(text()).toContain('Skipped a video')
  })

  describe('locked a moment too late', () => {
    it('starts at once during the countdown', async () => {
      queued(VIDEO_B)
      await watching()
      await videoEnds()
      await setHidden(true)
      await settle()
      expect(page()).toBe(`/watch/${VIDEO_B}`)
      expect(sound().getAttribute('src')).toBe(soundOf(VIDEO_B))
      expect(sound().paused).toBe(false)
    })

    it('starts the sound of the next video that is still loading', async () => {
      queued(VIDEO_B)
      await watching()
      await videoEnds()
      await click('Play now')
      expect(page()).toBe(`/watch/${VIDEO_B}`)
      await setHidden(true)
      await settle()
      expect(sound().getAttribute('src')).toBe(soundOf(VIDEO_B))
      expect(sound().paused).toBe(false)
      play.mockClear()
      await manifestParsed()
      expect(play.mock.contexts).not.toContain(video())
    })

    it('shows the next video even when the page\'s own request then fails', async () => {
      queued(VIDEO_B)
      await watching()
      await videoEnds()
      server.hold.add(`/stream/${VIDEO_B}`)
      await click('Play now')
      await setHidden(true)
      await settle()
      server.fail[`GET /stream/${VIDEO_B}`] = { status: 500 }
      await server.release(`/stream/${VIDEO_B}`)
      expect(text()).toContain(`Title ${VIDEO_B}`)
      expect(text()).not.toContain('Could not load video.')
    })

    it('does not talk over a song started while the next video loads', async () => {
      queued(VIDEO_B)
      await watching()
      await videoEnds()
      await click('Play now')
      await act(async () => useMusicStore.setState({ playing: true }))
      play.mockClear()
      await setHidden(true)
      await settle()
      expect(play.mock.contexts).not.toContain(sound())
    })

    it('starts nothing after Cancel', async () => {
      queued(VIDEO_B)
      await watching()
      await videoEnds()
      await click('Cancel')
      play.mockClear()
      await setHidden(true)
      await tick(10_000)
      expect(page()).toBe(`/watch/${VIDEO_A}`)
      expect(play).not.toHaveBeenCalled()
    })
  })

  describe('not looked up in time', () => {
    it('starts as soon as it is', async () => {
      queued(VIDEO_B)
      server.hold.add(`/stream/${VIDEO_B}`)
      await watching()
      await lock()
      await soundEnds()
      expect(page()).toBe(`/watch/${VIDEO_A}`)
      play.mockClear()
      await server.release(`/stream/${VIDEO_B}`)
      expect(page()).toBe(`/watch/${VIDEO_B}`)
      expect(play.mock.contexts.filter(c => c === sound())).toHaveLength(1)
    })

    it('does not once the page is shown again', async () => {
      queued(VIDEO_B)
      server.hold.add(`/stream/${VIDEO_B}`)
      await watching()
      await lock()
      await soundEnds()
      await unlock()
      play.mockClear()
      await server.release(`/stream/${VIDEO_B}`)
      expect(play.mock.contexts).not.toContain(sound())
    })

    it('opens nothing while hidden when it fails, and counts down on return', async () => {
      queued(VIDEO_B)
      server.fail[`GET /stream/${VIDEO_B}`] = { status: 500 }
      await watching()
      await lock()
      await soundEnds()
      await tick(30_000)
      expect(page()).toBe(`/watch/${VIDEO_A}`)
      expect(asked(VIDEO_B)).toBe(2)
      await unlock()
      for (let second = 0; second < 5; second++) await tick(1000)
      await settle()
      expect(page()).toBe(`/watch/${VIDEO_B}`)
    })

    it('never asks again after a 429', async () => {
      queued(VIDEO_B)
      server.fail[`GET /stream/${VIDEO_B}`] = { status: 429 }
      await watching()
      await lock()
      await tick(60_000)
      await playSound(95)
      expect(asked(VIDEO_B)).toBe(1)
    })
  })

  it('is ready after a drag to the last seconds from the lock screen', async () => {
    queued(VIDEO_B)
    server.streams[VIDEO_A] = streamFor(VIDEO_A, { duration: 1000 })
    await open()
    await manifestParsed()
    setMedia(video(), { duration: 1000 })
    await fire('playing')
    await playTo(30)
    expect(asked(VIDEO_B)).toBe(0)
    await lock()
    setMedia(sound(), { duration: 1000 })
    await playSound(995)
    expect(asked(VIDEO_B)).toBe(1)
  })

  it('stops when the video moves to another device', async () => {
    await act(async () => useConnectStore.setState({ enabled: true, connected: true, deviceId: 'this-device', activeDeviceId: 'this-device', devices: [OTHER_DEVICE] }))
    queued(VIDEO_B)
    await watching()
    await lock()
    await soundEnds()
    // The server pauses this device before it says the video is elsewhere
    await act(async () => { useConnectStore.getState().player!({ type: 'pause' }) })
    await act(async () => useConnectStore.setState({
      activeDeviceId: OTHER_DEVICE.id,
      playback: { video: { videoId: VIDEO_B }, position: 0, playing: true } as never,
    }))
    await settle()
    expect(sound().paused).toBe(true)
  })

  it.each([['the page closes', unmount], ['another video is opened', () => goTo(`/watch/${VIDEO_C}`)]])('stops when %s', async (_, leave) => {
    queued(VIDEO_B)
    await watching()
    await lock()
    await soundEnds()
    await leave()
    await settle()
    expect(sound().paused).toBe(true)
    expect(sound().getAttribute('src')).toBeNull()
  })

  it('stops on return when the picture failed for good while locked', async () => {
    queued(VIDEO_B)
    server.streams[VIDEO_B] = streamFor(VIDEO_B, { videoStreams: [], audioStreams: [] })
    await watching()
    await lock()
    await soundEnds()
    await playSound(20)
    await hlsEvent('error', { fatal: true, type: 'otherError' })
    expect(document.querySelector('video')).toBeNull()
    await unlock()
    expect(sound().paused).toBe(true)
  })

  it('still opens the next one while the picture floats over another app', async () => {
    queued(VIDEO_B)
    await watching()
    Object.defineProperty(video(), 'webkitPresentationMode', { configurable: true, value: 'picture-in-picture' })
    await setHidden(true)
    await videoEnds()
    for (let second = 0; second < 6; second++) await tick(1000)
    await settle()
    expect(page()).toBe(`/watch/${VIDEO_B}`)
  })

  it('counts down as before outside Safari, hidden or not', async () => {
    vi.spyOn(navigator, 'vendor', 'get').mockReturnValue('Google Inc.')
    queued(VIDEO_B)
    await watching()
    await setHidden(true)
    await videoEnds()
    for (let second = 0; second < 5; second++) await tick(1000)
    await settle()
    expect(page()).toBe(`/watch/${VIDEO_B}`)
    expect(asked(VIDEO_B)).toBe(1)
  })

  it('leaves a shown page in Safari as before: the countdown, then the page asks for the video', async () => {
    queued(VIDEO_B)
    await watching()
    const before = asked(VIDEO_B)
    await videoEnds()
    for (let second = 0; second < 5; second++) await tick(1000)
    await settle()
    expect(page()).toBe(`/watch/${VIDEO_B}`)
    expect(asked(VIDEO_B) - before).toBe(1)
    expect(sound()?.paused ?? true).toBe(true)
  })

  it('shows the new title on the lock screen and to other devices', async () => {
    await act(async () => useConnectStore.setState({ enabled: true, connected: true, deviceId: 'this-device', activeDeviceId: 'this-device', devices: [OTHER_DEVICE] }))
    queued(VIDEO_B)
    await watching()
    await lock()
    await soundEnds()
    server.sent.length = 0
    await playSound(10)
    await tick(5_000)
    expect(session.metadata?.title).toBe(`Title ${VIDEO_B}`)
    expect(JSON.stringify(server.sent.filter(r => r.url.includes('/connect/')).pop()?.data)).toContain(VIDEO_B)
  })
})

/** The browser says that the sound is heard */
async function soundIsHeard() {
  await act(async () => { sound().dispatchEvent(new Event('playing')) })
  await settle()
}
async function playSound(seconds: number) {
  setMedia(sound(), { currentTime: seconds, ended: false })
  await act(async () => { sound().dispatchEvent(new Event('timeupdate')) })
  await settle()
}
