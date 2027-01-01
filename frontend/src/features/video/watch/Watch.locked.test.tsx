// @vitest-environment jsdom
// A video's sound goes on when the phone is locked (#245). iPhone pauses the video and then hides the page.
import {
  OTHER_DEVICE, VIDEO_A, VIDEO_B, byTap, click, currentAddress, fire, goTo, hls, hlsEvent, inSafari, manifestParsed, open, play,
  playLikeIphone, playTo, requests, server, setHidden, setMedia, settle, setupWatchHarness, streamFor, text, tick,
  unmount, video, related,
} from './watchHarness'
import { act } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../offline/files', async original => ({
  ...await original<typeof import('../../../offline/files')>(),
  savedSongFile: vi.fn(async () => ({ url: 'blob:saved', duration: 200 })),
}))

import { initMusicPlayer, toggle } from '../../../player/player'
import { useMusicStore } from '../../../player/useMusicStore'
import { useAppStore } from '../../../store/useAppStore'
import { useConnectStore } from '../../../connect/useConnectStore'
import { mutedByApp, stopPlaying } from '../../../utils/leader'
import { unlockOnFirstTap } from './lockedSound'
import { usePartyStore } from '../../../party/partyStore'
import type { PartyView } from '../../../party/types'

setupWatchHarness()

type Handler = (details: { action: string; seekTime?: number }) => void
const handlers = new Map<string, Handler>()
const session = {
  metadata: null as null | { title: string },
  position: undefined as { position: number } | undefined,
  setActionHandler: (action: string, handler: Handler | null) => { if (handler) handlers.set(action, handler); else handlers.delete(action) },
  setPositionState: (state?: { position: number }) => { session.position = state },
}
Object.defineProperty(navigator, 'mediaSession', { configurable: true, value: session })
initMusicPlayer()

const SOUND = `https://media/${VIDEO_A}/audio.m3u8`
const MASTER = '#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="234",NAME="Default",URI="audio.m3u8"\n'
  + '#EXT-X-STREAM-INF:BANDWIDTH=1000,AUDIO="234"\nvideo.m3u8\n'
let master = MASTER
let segments: unknown[] = []

const sound = () => document.querySelector<HTMLAudioElement>('audio[data-video-sound]')!
const song = { id: 'song', title: 'Old song', artist: 'Singer', duration: 200, thumbnailUrl: '', kind: 'music' as const }

beforeEach(() => {
  inSafari()
  master = MASTER
  segments = []
  vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(
    String(url).includes('skipSegments') ? JSON.stringify(segments) : master)))
  vi.stubGlobal('MediaMetadata', class { constructor(init: object) { Object.assign(this, init) } })
  handlers.clear()
  session.metadata = null
  session.position = undefined
  useMusicStore.setState({ queue: [song], index: 0, resumeAt: 12, position: 12 })
  if (sound()) { sound().removeAttribute('src'); setMedia(sound(), { paused: true }) }
})

/** The video plays, at 30 s */
async function watching() {
  await open()
  await manifestParsed()
  await fire('loadedmetadata')
  await fire('playing')
  await playTo(30)
}
/** What iPhone does at a lock */
async function lock({ hiddenFirst = false } = {}) {
  if (hiddenFirst) {
    // Already paused, with its event still to come
    setMedia(video(), { paused: false })
    await setHidden(true)
    await act(async () => video().pause())
  } else {
    await act(async () => video().pause())
    await setHidden(true)
  }
  await settle()
}
const unlock = () => setHidden(false)
/** A song was playing before the video: it keeps its place in the player */
async function songFirst() {
  await act(async () => { toggle() })
  await settle()
}
async function soundPlaysTo(seconds: number) {
  setMedia(sound(), { currentTime: seconds })
  await act(async () => { sound().dispatchEvent(new Event('timeupdate')) })
  await settle()
}
const savedPositions = () => requests('POST', '/history').map(r => (r.data as { watchedSeconds: number }).watchedSeconds)
async function press(action: string, details: object = {}) {
  await act(async () => { handlers.get(action)?.({ action, ...details }) })
  await settle()
}

describe('locking the phone during a video', () => {
  it.each([['the pause first', false], ['hidden first', true]])('goes on as sound from the same place (%s)', async (_, hiddenFirst) => {
    await watching()
    setMedia(video(), { currentTime: 30 })
    video().playbackRate = 1.5
    video().volume = 0.4
    await lock({ hiddenFirst })
    expect(sound().getAttribute('src')).toBe(`/api/hls?url=${encodeURIComponent(SOUND)}`)
    expect(sound().paused).toBe(false)
    expect(sound().currentTime).toBe(30)
    expect(sound().playbackRate).toBe(1.5)
    expect(sound().volume).toBe(0.4)
    expect(video().paused).toBe(true)
    expect(hls().stopLoad).toHaveBeenCalled()
  })

  it('brings the picture back where the sound got to, and playing', async () => {
    await watching()
    await lock()
    hls().startLoad.mockClear()
    await soundPlaysTo(90)
    await unlock()
    expect(video().currentTime).toBe(90)
    expect(video().paused).toBe(false)
    expect(sound().paused).toBe(true)
    expect(hls().startLoad).toHaveBeenCalled()
  })

  it('works a second time, with the lock screen position set again', async () => {
    await watching()
    await lock()
    await soundPlaysTo(60)
    await unlock()
    session.position = undefined
    await lock()
    expect(sound().paused).toBe(false)
    expect(sound().currentTime).toBe(60)
    expect(session.position).toMatchObject({ position: 60 })
  })

  describe('leaves the video alone', () => {
    async function stays() {
      expect(sound()?.paused ?? true).toBe(true)
    }

    it('paused by the viewer', async () => {
      await watching()
      await act(async () => stopPlaying(video(), { meant: true }))
      await setHidden(true)
      await stays()
    })
    it('paused by the viewer with the play button', async () => {
      await watching()
      await click('Pause')
      await setHidden(true)
      await stays()
    })
    it('paused by the phone well before the lock', async () => {
      await watching()
      await act(async () => video().pause())
      await tick(10_000)
      await setHidden(true)
      await stays()
    })
    it('still playing in a hidden tab, as on a computer', async () => {
      await watching()
      await setHidden(true)
      await stays()
      expect(video().paused).toBe(false)
    })
    it('muted', async () => {
      await watching()
      video().muted = true
      await lock()
      await stays()
    })
    it('floating in picture in picture', async () => {
      await watching()
      Object.defineProperty(video(), 'webkitPresentationMode', { configurable: true, value: 'picture-in-picture' })
      await lock()
      await stays()
    })
    it('just after its floating window closed', async () => {
      await watching()
      const mode = (value: string) => {
        Object.defineProperty(video(), 'webkitPresentationMode', { configurable: true, value })
        return fire('webkitpresentationmodechanged')
      }
      await mode('picture-in-picture')
      await mode('inline')
      await lock()
      await stays()
    })
    it.each([
      ['with Audio only', () => useAppStore.setState({ backgroundAudioMode: true })],
      ['with the setting off', () => useAppStore.setState({ keepPlayingLocked: false })],
      ['when live', () => { server.streams[VIDEO_A] = streamFor(VIDEO_A, { isLive: true }) }],
      ['with no sound of its own', () => { master = '#EXTM3U\n' }],
    ])('%s', async (_, arrange) => {
      arrange()
      await watching()
      await lock()
      await stays()
    })
  })

  it('stays paused at the position it was paused at on the lock screen', async () => {
    await watching()
    await lock()
    await soundPlaysTo(50)
    await press('pause')
    await unlock()
    expect(video().paused).toBe(true)
    expect(video().currentTime).toBe(50)
  })

  it('follows a seek backwards from the lock screen', async () => {
    await watching()
    await lock()
    await press('seekto', { seekTime: 5 })
    await press('pause')
    await unlock()
    expect(video().currentTime).toBe(5)
  })

  it('goes where the sound got to even though play() said it failed', async () => {
    await watching()
    play.mockImplementationOnce(async function (this: HTMLMediaElement) {
      setMedia(this, { paused: false })
      throw Object.assign(new Error('interrupted'), { name: 'AbortError' })
    })
    await lock()
    await soundPlaysTo(75)
    await unlock()
    expect(video().currentTime).toBe(75)
    expect(video().paused).toBe(false)
  })

  it('keeps its place when the viewer returns while the sound is still loading', async () => {
    await watching()
    await lock()
    setMedia(sound(), { currentTime: 0 })
    await unlock()
    expect(video().currentTime).toBe(30)
    expect(video().paused).toBe(false)
  })

  it('sets the position before the video loads again', async () => {
    await watching()
    await lock()
    await soundPlaysTo(90)
    let loadedFrom: number | null = null
    hls().startLoad.mockImplementation(() => { loadedFrom = video().currentTime })
    await unlock()
    expect(loadedFrom).toBe(90)
  })

  it('when refused, offers the lock screen button and otherwise resumes where it was', async () => {
    await byTap(watching)
    playLikeIphone()
    await lock()
    expect(sound().paused).toBe(true)
    expect(handlers.has('play')).toBe(true)
    await byTap(async () => unlock())
    expect(video().currentTime).toBe(30)
    expect(video().paused).toBe(false)
  })

  it('saves progress from the sound', async () => {
    await watching()
    await lock()
    await soundPlaysTo(45)
    expect(savedPositions()).toContain(45)
  })

  it('skips sponsor parts in the sound', async () => {
    segments = [{ UUID: 's', category: 'sponsor', segment: [40, 55], actionType: 'skip' }]
    await watching()
    await lock()
    await soundPlaysTo(41)
    expect(sound().currentTime).toBe(55)
  })

  it('reports the sound to the other devices, and obeys their pause', async () => {
    await act(async () => useConnectStore.setState({ enabled: true, connected: true, deviceId: 'this-device', activeDeviceId: 'this-device', devices: [OTHER_DEVICE] }))
    await watching()
    server.sent.length = 0
    await lock()
    await soundPlaysTo(42)
    await tick(5_000)
    const last = server.sent.filter(r => r.url.includes('/connect/')).pop()
    expect(JSON.stringify(last?.data)).toMatch(/"position":42.*"playing":true/)
    await act(async () => { useConnectStore.getState().player?.({ type: 'pause' }) })
    await settle()
    expect(sound().paused).toBe(true)
    await unlock()
    expect(video().paused).toBe(true)
    expect(video().currentTime).toBe(42)
  })

  it('gives the lock screen back to the video, and to the song once the page closes', async () => {
    await songFirst()
    await watching()
    await lock()
    await press('seekto', { seekTime: 60 })
    expect(sound().currentTime).toBe(60)
    await press('pause')
    await unlock()
    await press('seekto', { seekTime: 20 })
    expect(video().currentTime).toBe(20)
    await unmount()
    expect(session.metadata?.title).toBe('Old song')
  })

  it('stops the sound when the page closes, and the song gets the lock screen back', async () => {
    await songFirst()
    await watching()
    await lock()
    await unmount()
    await settle()
    expect(sound().paused).toBe(true)
    expect(sound().getAttribute('src')).toBeNull()
    expect(session.metadata?.title).toBe('Old song')
  })

  // With the next video ready it would start at once: Watch.nextlocked.test.tsx
  it('offers the next video only on return when it could not be looked up', async () => {
    server.streams[VIDEO_A] = streamFor(VIDEO_A, { relatedVideos: [related(VIDEO_B)] })
    server.fail[`GET /stream/${VIDEO_B}`] = { status: 429 }
    await watching()
    await lock()
    setMedia(sound(), { currentTime: 100, paused: true, ended: true })
    await act(async () => { sound().dispatchEvent(new Event('ended')) })
    await settle()
    expect(savedPositions()).toContain(100)
    await tick(20_000)
    expect(currentAddress()).toBe(`/watch/${VIDEO_A}`)
    expect(text()).not.toContain(`Title ${VIDEO_B}Play`)
    await unlock()
    expect(video().currentTime).toBe(100)
    expect(video().paused).toBe(true)
    for (let second = 0; second < 5; second++) await tick(1000)
    await settle()
    expect(currentAddress()).toBe(`/watch/${VIDEO_B}`)
  })

  // iPhone's lock screen shows the element last used during a tap, playing or not, but never a muted one (#279)
  describe('mutes whichever of the two does not lead', () => {
    const heard = async () => {
      await act(async () => { sound().dispatchEvent(new Event('playing')) })
      await settle()
    }

    it('the video once the sound is heard, not before, and unmuted before it plays again', async () => {
      await watching()
      expect(sound().muted).toBe(true)
      await lock()
      expect(sound().muted).toBe(false)
      expect(video().muted).toBe(false)
      await heard()
      expect(video().muted).toBe(true)
      expect(sound().muted).toBe(false)
      await soundPlaysTo(42)
      let mutedAtPlay: boolean | null = null
      video().addEventListener('play', () => { mutedAtPlay = video().muted })
      await unlock()
      expect(mutedAtPlay).toBe(false)
      expect(sound().muted).toBe(true)
      // And the next lock works the same
      await lock()
      expect(sound().paused).toBe(false)
    })

    it('not the video when the return came first', async () => {
      await watching()
      await lock()
      await unlock()
      await heard()
      expect(video().muted).toBe(false)
    })

    it('leaves the viewer\'s own mute alone', async () => {
      await watching()
      video().muted = true
      await lock()
      await unlock()
      expect(video().muted).toBe(true)
      expect(sound().muted).toBe(true)
    })

    it('the sound after a song starts', async () => {
      await watching()
      await songFirst()
      expect(sound().muted).toBe(true)
    })

    it('the sound after a move to another device, and the video is as before', async () => {
      await act(async () => useConnectStore.setState({ enabled: true, connected: true, deviceId: 'this-device', activeDeviceId: 'this-device', devices: [OTHER_DEVICE] }))
      await watching()
      await lock()
      await heard()
      const before = video()
      // The server pauses this device before it says the video is elsewhere
      await act(async () => { useConnectStore.getState().player!({ type: 'pause' }) })
      await act(async () => useConnectStore.setState({
        activeDeviceId: OTHER_DEVICE.id,
        playback: { video: { videoId: VIDEO_A }, position: 0, playing: true } as never,
      }))
      await settle()
      expect(sound().paused).toBe(true)
      expect(sound().muted).toBe(true)
      // Muted by the app until it plays again, never as the viewer's own mute
      expect(!before.muted || mutedByApp(before)).toBe(true)
    })

    it('both when the page closes, with the position saved', async () => {
      await watching()
      await playTo(47)
      const before = video()
      await unmount()
      expect(before.muted).toBe(true)
      expect(sound().muted).toBe(true)
      const left = vi.mocked(fetch).mock.calls.filter(([url]) => url === '/api/history').pop()
      expect(JSON.parse(String(left?.[1]?.body)).watchedSeconds).toBe(47)
    })
  })

  it('stops the sound when another video is opened', async () => {
    await watching()
    await lock()
    await goTo(`/watch/${VIDEO_B}`)
    expect(sound().paused).toBe(true)
    expect(sound().getAttribute('src')).toBeNull()
  })

  it('stops the sound when a song plays, and stays stopped on return', async () => {
    await watching()
    await lock()
    await act(async () => { toggle() })
    await settle()
    expect(useMusicStore.getState().playing).toBe(true)
    expect(sound().paused).toBe(true)
    await unlock()
    expect(video().paused).toBe(true)
  })

  it('empties the sound when a song starts, and fills it again when the video plays (#279)', async () => {
    await watching()
    expect(sound().getAttribute('src')).not.toBeNull()
    await songFirst()
    expect(sound().getAttribute('src')).toBeNull()
    await act(async () => { toggle() })
    await settle()
    await fire('playing')
    expect(sound().getAttribute('src')).toBe(`/api/hls?url=${encodeURIComponent(SOUND)}`)
  })

  it('looks the sound up again when a song started during the lookup', async () => {
    let answer = () => {}
    const held = new Promise<void>(go => { answer = go })
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (String(url).includes('skipSegments')) return new Response('[]')
      await held
      return new Response(master)
    }))
    await watching()
    await songFirst()
    await act(async () => answer())
    await settle()
    await act(async () => { toggle() })
    await settle()
    await fire('playing')
    expect(sound().getAttribute('src')).toBe(`/api/hls?url=${encodeURIComponent(SOUND)}`)
  })

  it('pauses the music when the sound starts', async () => {
    await watching()
    await act(async () => { toggle() })
    await settle()
    setMedia(video(), { paused: false })
    await act(async () => { await sound().play() })
    await settle()
    expect(useMusicStore.getState().playing).toBe(false)
  })

  it('is unlocked by the first tap, which only calls load()', async () => {
    const load = vi.spyOn(HTMLMediaElement.prototype, 'load')
    unlockOnFirstTap()
    unlockOnFirstTap()
    play.mockClear()
    await act(async () => document.body.click())
    await act(async () => document.body.click())
    expect(load).toHaveBeenCalledTimes(1)
    // iPhone's lock screen can show this paused element instead of a song that plays, once it has a file (#279)
    expect(sound().hasAttribute('src')).toBe(false)
    expect(play).not.toHaveBeenCalled()
  })
})

describe('a decoding error while the sound leads (#271)', () => {
  it('starts nothing until the picture is wanted again', async () => {
    await watching()
    await lock()
    const player = hls()
    await hlsEvent('error', { fatal: true, type: 'media' })
    expect(player.recoverMediaError).not.toHaveBeenCalled()
    await unlock()
    await settle()
    expect(player.recoverMediaError).toHaveBeenCalledTimes(1)
  })
})

describe('in a watch party', () => {
  const party = (seq: number, phase: 'playing' | 'paused', position: number): PartyView => ({
    id: 'p1', item: { kind: 'youtube', id: VIDEO_A, title: 'T', duration: 100 },
    playback: { phase, position, at: Date.now(), speed: 1 }, rev: seq, seq, serverTime: Date.now(),
    hostId: 'm1', you: 'm1', members: [{ id: 'm1', name: 'Me', status: 'playing' }],
  })
  const original = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'readyState')!
  beforeEach(() => {
    Object.defineProperty(HTMLMediaElement.prototype, 'readyState', { configurable: true, get: () => 4 })
    return () => {
      Object.defineProperty(HTMLMediaElement.prototype, 'readyState', original)
      usePartyStore.setState({ mine: null })
    }
  })

  it('keeps the leading sound in the party, and the lock does not drop out of it', async () => {
    await watching()
    await act(async () => usePartyStore.setState({ mine: party(1, 'playing', 30), noticeSeq: 1 }))
    await tick(600)
    await lock()
    await tick(2_000)
    expect(sound().paused).toBe(false)
    expect(text()).not.toContain('You dropped out')
    expect(requests('POST', '/party/p1/do')).toEqual([])
    await act(async () => usePartyStore.getState().applyView(party(2, 'paused', 35)))
    await tick(600)
    expect(sound().paused).toBe(true)
    expect(sound().currentTime).toBe(35)
  })
})
