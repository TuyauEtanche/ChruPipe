// @vitest-environment jsdom
// Going from one video to the next on the same <video> (#241): iPhone only lets an element start by itself once a
// tap has started it, and nothing of the previous video may be left on it.
import {
  VIDEO_A, VIDEO_B, anotherDeviceIsActive, byTap, click, currentAddress, fire, goTo, hls, manifestParsed, open, page, play, playLikeIphone,
  playTo, proxied, related, requests, server, settle, setupWatchHarness, sourceOf, streamFor, text, tick, video, videoEnds,
} from './watchHarness'
import { act } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '../../../store/useAppStore'
import { useConnectStore } from '../../../connect/useConnectStore'
import type { HistoryModel } from '../../../types'

setupWatchHarness()

const progressive = (id: string) => streamFor(id, { hlsUrl: undefined })
async function countDown() {
  for (let second = 0; second < 5; second++) await tick(1000)
  await settle()
}
const saves = (videoId: string) => requests('POST', '/history')
  .map(r => r.data as HistoryModel).filter(h => h.videoId === videoId && h.watchedSeconds >= 0)

describe('the next video on iPhone', () => {
  const kinds = {
    'an adaptive stream': () => {},
    'a plain file': () => { for (const id of [VIDEO_A, VIDEO_B]) server.streams[id] = progressive(id) },
    'Audio only': () => {
      for (const id of [VIDEO_A, VIDEO_B]) {
        server.streams[id] = streamFor(id, {
          audioStreams: [{ url: `https://media/${id}/audio`, quality: '128k', format: 'M4A', isVideoOnly: false, codec: 'mp4a' }],
        })
      }
      useAppStore.setState({ backgroundAudioMode: true })
    },
  }
  for (const [kind, prepare] of Object.entries(kinds)) {
    for (const fullscreen of [true, false]) {
      it(`starts by itself after the countdown: ${kind}, ${fullscreen ? 'fullscreen' : 'on the page'}`, async () => {
        playLikeIphone()
        prepare()
        const adaptive = kind === 'an adaptive stream'
        server.streams[VIDEO_A].relatedVideos = [related(VIDEO_B)]
        await byTap(async () => {
          await open()
          if (adaptive) await manifestParsed()
        })
        expect(video().paused).toBe(false)
        if (fullscreen) await click('Full screen')
        await videoEnds()
        await countDown()
        expect(currentAddress()).toBe(`/watch/${VIDEO_B}`)
        if (adaptive) {
          await manifestParsed()
          expect(hls().attachMedia).toHaveBeenCalledWith(video())
        } else {
          expect(sourceOf()).toContain(VIDEO_B)
        }
        expect(video().paused).toBe(false)
      })
    }
  }

  it('would refuse a <video> that no tap has started', async () => {
    playLikeIphone()
    await open()
    await manifestParsed()
    expect(video().paused).toBe(true)
  })
})

describe('Audio only, while the sound is still being looked up', () => {
  const sound = (id: string) => `https://media/${id}/sound.m3u8`
  const forSafari = (id: string) => `/api/hls?url=${encodeURIComponent(sound(id))}`
  let found: (() => void)[]
  /** Safari, with every sound lookup waiting until found */
  function safariWithSlowLookups() {
    found = []
    vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('maybe')
    vi.spyOn(navigator, 'vendor', 'get').mockReturnValue('Apple Computer, Inc.')
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      const id = [VIDEO_A, VIDEO_B].find(v => url.startsWith('/api/proxy') && url.includes(v))
      if (!id) return Promise.resolve(new Response('[]'))
      return new Promise<Response>(resolve => found.push(() => resolve(new Response([
        '#EXTM3U',
        `#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="234",NAME="English",LANGUAGE="en",DEFAULT=YES,AUTOSELECT=YES,URI="${sound(id)}"`,
        '#EXT-X-STREAM-INF:BANDWIDTH=900,AUDIO="234"', 'https://media/720.m3u8',
      ].join('\n')))))
    }))
    for (const id of [VIDEO_A, VIDEO_B]) {
      server.streams[id] = streamFor(id, {
        relatedVideos: id === VIDEO_A ? [related(VIDEO_B)] : [],
        audioStreams: [{ url: `https://media/${id}/audio`, quality: '128', format: 'M4A', isVideoOnly: false, codec: 'mp4a', audioLanguage: 'en' }],
      })
    }
  }
  const soundIsFound = async () => {
    expect(found.length).toBeGreaterThan(0)
    await act(async () => { found.splice(0).forEach(go => go()) })
    await settle()
  }
  afterEach(() => { vi.restoreAllMocks() })

  it('iPhone: plays the sound when turned on, and the next video after it, on the same <video>', async () => {
    playLikeIphone()
    safariWithSlowLookups()
    await byTap(async () => { await open(); await manifestParsed() })
    const element = video()
    await playTo(25)
    await click('Background audio only')
    await soundIsFound()
    expect(sourceOf()).toBe(forSafari(VIDEO_A))
    expect(element.paused).toBe(false)

    await videoEnds()
    await countDown()
    expect(currentAddress()).toBe(`/watch/${VIDEO_B}`)
    expect(text()).toContain('Loading audio...')
    expect(video()).toBe(element)
    expect(sourceOf()).toBeNull()
    await soundIsFound()
    expect(text()).not.toContain('Loading audio...')
    expect(video()).toBe(element)
    expect(sourceOf()).toBe(forSafari(VIDEO_B))
    expect(element.paused).toBe(false)
  })

  it('stays paused when the video moved to another device before the sound was found', async () => {
    safariWithSlowLookups()
    useConnectStore.setState({ enabled: true, connected: true, deviceId: 'this-device', activeDeviceId: 'this-device' })
    await open()
    await manifestParsed()
    await playTo(25)
    await click('Background audio only')
    await act(async () => video().pause())
    await act(async () => anotherDeviceIsActive({ playback: { video: { videoId: VIDEO_A, title: 'T', thumbnailUrl: '', duration: 100 } } }))
    await settle()
    play.mockClear()
    await soundIsFound()
    expect(sourceOf()).toBe(forSafari(VIDEO_A))
    expect(video().paused).toBe(true)
    expect(video().autoplay).toBe(false)
    expect(play).not.toHaveBeenCalled()
    await fire('loadedmetadata')
    expect(video().currentTime).toBe(25)

    // Back on this device, the next source starts by itself again
    await act(async () => useConnectStore.setState({ activeDeviceId: 'this-device', playback: null }))
    await settle()
    await click('Background audio only')
    expect(video().autoplay).toBe(true)
  })
})

describe('while another device plays', () => {
  it('never starts here on the way to the remote card', async () => {
    for (const id of [VIDEO_A, VIDEO_B]) server.streams[id] = progressive(id)
    await open()
    await act(async () => anotherDeviceIsActive())
    play.mockClear()
    await goTo(`/watch/${VIDEO_B}`)
    expect(text()).toContain('Living room')
    expect(play).not.toHaveBeenCalled()
  })

  it('leaves the paused player under the card alone', async () => {
    for (const id of [VIDEO_A, VIDEO_B]) server.streams[id] = progressive(id)
    useConnectStore.setState({ enabled: true, connected: true, deviceId: 'this-device', activeDeviceId: 'this-device' })
    await open()
    await goTo(`/watch/${VIDEO_B}`)
    const element = video()
    await playTo(60)
    await act(async () => element.pause())
    play.mockClear()
    await act(async () => anotherDeviceIsActive({ playback: { video: { videoId: VIDEO_B, title: 'T', thumbnailUrl: '', duration: 100 } } }))
    await settle()
    expect(text()).toContain('Living room')
    await act(async () => useConnectStore.setState({ activeDeviceId: null }))
    await settle()
    expect(video()).toBe(element)
    expect(element.currentTime).toBe(60)
    expect(element.paused).toBe(true)
    expect(play).not.toHaveBeenCalled()
  })
})

describe('nothing of the previous video is left', () => {
  it('stops it while the next one loads', async () => {
    server.streams[VIDEO_A] = progressive(VIDEO_A)
    await open()
    await playTo(40)
    server.hold.add(`/stream/${VIDEO_B}`)
    await goTo(`/watch/${VIDEO_B}`)
    expect(text()).toContain('Loading video...')
    expect(sourceOf()).toBeNull()
    expect(video().currentTime).toBe(0)
    expect(video().paused).toBe(true)
  })

  for (const kind of ['adaptive', 'plain'] as const) {
    it(`resumes an already loaded video at its own place and saves nothing wrong (${kind})`, async () => {
      if (kind === 'plain') for (const id of [VIDEO_A, VIDEO_B]) server.streams[id] = progressive(id)
      server.history = [{ id: 1, videoId: VIDEO_B, watchedSeconds: 30, duration: 100 } as HistoryModel]
      await open(`/watch/${VIDEO_B}`)
      await goTo(`/watch/${VIDEO_A}`)
      await playTo(72)
      await goTo(`/watch/${VIDEO_B}`)
      await fire('loadedmetadata')
      await fire('pause')
      expect(video().currentTime).not.toBe(72)
      expect(saves(VIDEO_B).map(s => s.watchedSeconds)).not.toContain(72)
    })
  }

  it('starts the next video where History says', async () => {
    server.streams[VIDEO_A] = progressive(VIDEO_A)
    server.streams[VIDEO_B] = progressive(VIDEO_B)
    server.history = [{ id: 1, videoId: VIDEO_B, watchedSeconds: 30, duration: 100 } as HistoryModel]
    await open()
    await playTo(72)
    await goTo(`/watch/${VIDEO_B}`)
    await fire('loadedmetadata')
    expect(video().currentTime).toBe(30)
  })

  it('keeps the chosen speed', async () => {
    server.streams[VIDEO_A] = progressive(VIDEO_A)
    server.streams[VIDEO_B] = progressive(VIDEO_B)
    await open()
    await act(async () => { video().playbackRate = 1.5 })
    await fire('ratechange')
    await goTo(`/watch/${VIDEO_B}`)
    expect(sourceOf()).toBe(proxied(`https://media/${VIDEO_B}/720`, VIDEO_B))
    expect(video().playbackRate).toBe(1.5)
    await fire('ratechange')
    expect(useAppStore.getState().playbackRate).toBe(1.5)
  })
})

it('shows the player while the next video loads, and the plain page for a first one', async () => {
  server.hold.add(`/stream/${VIDEO_A}`)
  await open()
  expect(page().querySelector('video')).toBeNull()
  await server.release(`/stream/${VIDEO_A}`)
  const element = video()
  server.hold.add(`/stream/${VIDEO_B}`)
  await goTo(`/watch/${VIDEO_B}`)
  expect(video()).toBe(element)
  await server.release(`/stream/${VIDEO_B}`)
  expect(video()).toBe(element)
})
