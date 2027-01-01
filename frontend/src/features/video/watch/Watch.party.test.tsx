// @vitest-environment jsdom
/** The watch page in a watch party (#323): what it does for the party, and what it leaves alone */
import {
  OTHER_DEVICE, VIDEO_A, VIDEO_B, VIDEO_C, click, currentAddress, findButton, fire, goTo, lastOf, open, pause, play, related, server, setHidden, setMedia,
  settle, setupWatchHarness, text, tick, unmount, video, videoEnds,
} from './watchHarness'
import { act } from 'react'
import { beforeEach, describe, expect, it } from 'vitest'
import { api } from '../../../api/client'
import { useConnectStore } from '../../../connect/useConnectStore'
import { useAppStore } from '../../../store/useAppStore'
import { usePartyStore } from '../../../party/partyStore'
import { remember } from '../../../party/session'
import { hideMessage, useSnackbar } from '../../../components/ui/snackbarStore'
import type { PartyView } from '../../../party/types'

setupWatchHarness()

let now: PartyView
let seq = 1
/** What the party's server answers with 404 */
let gone = false

function view(changes: Partial<PartyView['playback']> = {}, extra: Partial<PartyView> = {}): PartyView {
  seq++
  return {
    id: 'p1', item: { kind: 'youtube', id: VIDEO_A, title: 'Title', duration: 100 },
    playback: { phase: 'paused', position: 0, at: Date.now(), speed: 1, ...changes },
    rev: seq, seq, serverTime: Date.now(), hostId: 'm1', you: 'm1',
    members: [
      { id: 'm1', name: 'Me', status: 'ready', deviceId: 'this-device' },
      { id: 'm2', name: 'Sam', status: 'ready' },
    ],
    ...extra,
  }
}

const posts = (path: string) => server.sent.filter(s => s.method === 'POST' && s.url === path).map(s => s.data as Record<string, unknown>)
const did = () => posts('/party/p1/do')
const reports = () => posts('/party/p1/report')

let loaded = 4
beforeEach(() => {
  seq = 1
  gone = false
  loaded = 4
  Object.defineProperty(HTMLMediaElement.prototype, 'readyState', { configurable: true, get: () => loaded })
  usePartyStore.setState({ open: [], mine: null, dismissed: [], noticeSeq: 0 })
  useConnectStore.setState({ deviceId: 'this-device', partyDevices: [] })
  sessionStorage.clear()
  hideMessage()
  const pageAnswers = api.defaults.adapter as (config: unknown) => Promise<unknown>
  api.defaults.adapter = async config => {
    const answer = await pageAnswers(config) as { data: unknown }
    if (!config.url?.startsWith('/party')) return answer as never
    if (gone) throw Object.assign(new Error('gone'), { response: { status: 404 } })
    if (config.url === '/party/time') return { ...answer, data: { serverTime: Date.now() } } as never
    return { ...answer, data: { ...now, serverTime: Date.now() } } as never
  }
})

/** Opens the page already in a party */
async function openIn(changes: Partial<PartyView['playback']> = {}, extra: Partial<PartyView> = {}) {
  now = view(changes, extra)
  usePartyStore.setState({ mine: now, noticeSeq: now.seq })
  await open()
  await fire('loadedmetadata')
}

/** News from the server */
async function news(changes: Partial<PartyView['playback']>, extra: Partial<PartyView> = {}) {
  now = view(changes, extra)
  await act(async () => usePartyStore.getState().applyView(now))
  await tick(600)
}

const playing = (position = 0) => ({ phase: 'playing' as const, position, at: Date.now() })

describe('the player', () => {
  it('waits for the party, placed where the party is, whatever History says', async () => {
    server.history = [{ videoId: VIDEO_A, watchedSeconds: 70, duration: 100 } as never]
    await openIn({ position: 30 })
    expect(video().autoplay).toBe(false)
    expect(video().paused).toBe(true)
    expect(video().currentTime).toBe(30)
    await tick(5_500)
    expect(lastOf(reports())).toMatchObject({ status: 'ready', position: 30 })
  })

  it('starts when the party plays, and stops when it pauses', async () => {
    await openIn()
    await news(playing(10))
    expect(video().paused).toBe(false)
    expect(video().currentTime).toBeGreaterThanOrEqual(10)
    expect(text()).toContain('Watching with Sam')
    await news({ position: 12 })
    expect(video().paused).toBe(true)
    expect(did()).toEqual([])
  })

  it('takes the party\'s speed and leaves the viewer\'s own alone', async () => {
    useAppStore.setState({ playbackRate: 1.25 })
    await openIn({ speed: 1.5 })
    expect(video().playbackRate).toBe(1.5)
    await fire('ratechange')
    expect(useAppStore.getState().playbackRate).toBe(1.25)
    expect(did()).toEqual([])
  })

  it('makes a change of speed in the player everyone\'s', async () => {
    await openIn()
    video().playbackRate = 2
    await fire('ratechange')
    expect(did()).toContainEqual({ deviceId: 'this-device', action: 'speed', speed: 2 })
  })

  it('does not count down to another video', async () => {
    useAppStore.setState({ autoplay: true })
    server.streams[VIDEO_A].relatedVideos = [related(VIDEO_B)]
    await openIn(playing(99), { hostId: 'm2' })
    await videoEnds()
    expect(text()).not.toContain('Up next')
    await news({ position: 100 }, { hostId: 'm2' })
    expect(text()).toContain('Sam picks the next video')
  })

  it('does not go to the device the profile\'s videos go to', async () => {
    useConnectStore.setState({
      enabled: true, connected: true, activeDeviceId: OTHER_DEVICE.id, videosGoTo: OTHER_DEVICE.id, devices: [OTHER_DEVICE],
    })
    await openIn()
    expect(posts('/connect/command')).toEqual([])
    expect(video()).toBeTruthy()
    // Nor once the party is over
    await act(async () => usePartyStore.getState().exit('p1'))
    await settle()
    expect(posts('/connect/command')).toEqual([])
  })
})

describe('catching up', () => {
  const sentSince = (count: number) => reports().slice(count).map(r => r.status)

  it('is not a stall for 3 s, and is one after that', async () => {
    await openIn(playing(10))
    await tick(600)
    await news(playing(40))
    const before = reports().length
    loaded = 2
    await tick(1_000)
    expect(sentSince(before)).toEqual([])
    await tick(3_000)
    expect(sentSince(before)).toContain('loading')
  })

  it('is over once the player has landed in what it had loaded', async () => {
    await openIn(playing(10))
    await tick(600)
    await news(playing(40))
    await fire('seeked')
    loaded = 2
    const before = reports().length
    await tick(1_000)
    expect(sentSince(before)).toContain('loading')
  })

  it('never says playing while seeking', async () => {
    await openIn(playing(10))
    await tick(600)
    await act(async () => { pause.call(video()) })
    await tick(2_000)
    Object.defineProperty(video(), 'seeking', { configurable: true, get: () => true })
    const before = reports().length
    await click('Back to the party')
    await tick(6_000)
    expect(sentSince(before)).not.toContain('playing')
  })
})

describe('the common start', () => {
  it('is kept by a player that never lands exactly', async () => {
    let place = 0
    await openIn({ position: 10 })
    Object.defineProperty(video(), 'currentTime', { configurable: true, get: () => place, set: (to: number) => { place = to + 0.5 } })
    now = view({ phase: 'playing', position: 20, at: Date.now() + 1_200 })
    await act(async () => usePartyStore.getState().applyView(now))
    await tick(1_100)
    expect(video().paused).toBe(true)
    await tick(150)
    expect(video().paused).toBe(false)
  })
})

describe('the viewer', () => {
  it('plays for everyone, and sees that it is starting', async () => {
    await openIn()
    play.mockClear()
    server.hold.add('/party/p1/do')
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k' })) })
    await settle()
    expect(did()).toEqual([{ deviceId: 'this-device', action: 'play', position: 0 }])
    expect(text()).toContain('Starting…')
    expect(play).not.toHaveBeenCalled()
  })

  it('pauses here at once, and for everyone', async () => {
    await openIn(playing(10))
    await tick(600)
    expect(video().paused).toBe(false)
    server.hold.add('/party/p1/do')
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k' })) })
    expect(video().paused).toBe(true)
    // Nothing starts it again while the party hasn't answered
    await tick(1_500)
    expect(video().paused).toBe(true)
    now = view({ position: 10 })
    await server.release('/party/p1/do')
    expect(did()[0]).toMatchObject({ action: 'pause' })
  })

  it('seeks for everyone, once for a burst', async () => {
    await openIn({ position: 10 })
    for (let i = 0; i < 3; i++) await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' })) })
    await tick(600)
    expect(did()).toEqual([{ deviceId: 'this-device', action: 'seek', position: 25 }])
  })

  it('starts a party everyone had stepped away from with one press', async () => {
    await openIn(playing(10))
    await tick(600)
    await act(async () => { pause.call(video()) })
    await tick(2_000)
    await news({ position: 12 })
    server.hold.add('/party/p1/do')
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k' })) })
    await settle()
    expect(did()).toEqual([expect.objectContaining({ action: 'play' })])
    expect(text()).not.toContain('You dropped out')
  })

  it('is not left waiting by a seek from before it changed party', async () => {
    await openIn({ position: 10 })
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' })) })
    now = view(playing(10), { id: 'p2' })
    await act(async () => usePartyStore.setState({ mine: now, noticeSeq: now.seq }))
    await tick(1_000)
    expect(video().paused).toBe(false)
  })

  it('is told when the party can\'t be reached', async () => {
    await openIn()
    server.fail['POST /party/p1/do'] = { status: 500 }
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k' })) })
    await settle()
    expect(useSnackbar.getState().message?.text).toContain("Couldn't reach the party")
  })
})

describe('a pause nobody here asked for', () => {
  const outside = async () => { await act(async () => { pause.call(video()) }) }

  it('takes only this device out, and it can come back', async () => {
    await openIn(playing(10))
    await tick(600)
    await outside()
    await tick(2_000)
    expect(did()).toEqual([])
    expect(lastOf(reports())).toMatchObject({ status: 'away' })
    expect(video().paused).toBe(true)
    expect(text()).toContain('You dropped out of the party')
    await click('Back to the party')
    expect(video().paused).toBe(false)
    expect(text()).not.toContain('You dropped out')
  })

  it('comes back by itself when the page is seen again', async () => {
    await openIn(playing(10))
    await tick(600)
    await setHidden(true)
    await outside()
    await tick(2_000)
    await setHidden(false)
    await settle()
    expect(video().paused).toBe(false)
  })

  it('is not one: a source being replaced', async () => {
    await openIn(playing(10))
    await tick(600)
    await outside()
    await fire('emptied')
    await tick(2_000)
    expect(text()).not.toContain('You dropped out')
    expect(video().paused).toBe(false)
  })

  it('is not yet one while nothing is loaded', async () => {
    await openIn(playing(10))
    await tick(600)
    loaded = 1
    await outside()
    await tick(3_000)
    expect(text()).not.toContain('You dropped out')
    expect(reports().some(r => r.status === 'away')).toBe(false)
  })
})

describe('a party that is there before the video', () => {
  it('still notices a pause nobody asked for', async () => {
    server.hold.add(`/stream/${VIDEO_A}`)
    now = view(playing(10))
    usePartyStore.setState({ mine: now, noticeSeq: now.seq })
    await open()
    await server.release(`/stream/${VIDEO_A}`)
    await fire('loadedmetadata')
    await tick(1_000)
    expect(video().paused).toBe(false)
    await act(async () => { pause.call(video()) })
    await tick(2_000)
    expect(text()).toContain('You dropped out of the party')
  })
})

describe('the end of it', () => {
  it('says the party ended when the server no longer knows it, and keeps playing alone', async () => {
    await openIn(playing(10))
    await tick(600)
    gone = true
    await tick(5_500)
    expect(usePartyStore.getState().mine).toBeNull()
    expect(useSnackbar.getState().message?.text).toBe('The party ended.')
    expect(video().paused).toBe(false)
  })

  it('says so too when the host ends it', async () => {
    await openIn()
    remember(now)
    await act(async () => usePartyStore.getState().applyNotice({ seq: now.seq + 1, open: [], mine: null }))
    await settle()
    expect(useSnackbar.getState().message?.text).toBe('The party ended.')
  })

  it('leaves when the page is left, with a way back', async () => {
    await openIn()
    await unmount()
    await tick(50)
    expect(posts('/party/p1/leave')).toEqual([{ deviceId: 'this-device' }])
    expect(useSnackbar.getState().message).toMatchObject({ text: 'You left the party', action: { label: 'Rejoin' } })
  })

  it('leaves when someone who isn\'t the host opens another video', async () => {
    await openIn({}, { hostId: 'm2' })
    await goTo(`/watch/${VIDEO_B}`)
    await tick(50)
    expect(posts('/party/p1/leave')).toHaveLength(1)
    expect(usePartyStore.getState().mine).toBeNull()
  })

  it('can be left from the sheet', async () => {
    await openIn()
    await click('Watch together')
    await click('Leave')
    expect(posts('/party/p1/leave')).toHaveLength(1)
  })
})

describe('the next video', () => {
  const moved = () => posts('/party/p1/video')
  const onVideo = (id: string, extra: Partial<PartyView> = {}) =>
    ({ item: { kind: 'youtube', id, title: 'Next', duration: 100 }, ...extra })

  it('is taken along when the host opens it, once', async () => {
    await openIn()
    now = view({ phase: 'gathering' }, onVideo(VIDEO_B))
    await goTo(`/watch/${VIDEO_B}`)
    await tick(600)
    expect(moved()).toEqual([{
      deviceId: 'this-device', from: VIDEO_A,
      item: { kind: 'youtube', id: VIDEO_B, title: `Title ${VIDEO_B}`, duration: 100 },
    }])
    expect(posts('/party/p1/leave')).toEqual([])
    expect(usePartyStore.getState().mine?.item.id).toBe(VIDEO_B)
    expect(video().autoplay).toBe(false)
  })

  it('ends on the last of two quick clicks, for the page and the party', async () => {
    await openIn()
    // As the server does it: only from the video it is on
    let on = VIDEO_A
    const answers = api.defaults.adapter as (config: unknown) => Promise<unknown>
    api.defaults.adapter = async config => {
      const answer = await answers(config) as { data: unknown }
      if (config.url !== '/party/p1/video') return answer as never
      const { from, item } = JSON.parse(config.data as string) as { from: string; item: { id: string } }
      if (from === on) on = item.id
      return { ...answer, data: view({ phase: 'gathering' }, onVideo(on)) } as never
    }
    server.hold.add('/party/p1/video')
    await goTo(`/watch/${VIDEO_B}`)
    await goTo(`/watch/${VIDEO_C}`)
    // The party is still between two videos: no second party is offered
    expect(findButton('Watch together')).toBeUndefined()
    await server.release('/party/p1/video')
    await tick(600)
    expect(moved().map(m => [m.from, (m.item as { id: string }).id])).toEqual([
      [VIDEO_A, VIDEO_B], [VIDEO_A, VIDEO_C], [VIDEO_B, VIDEO_C],
    ])
    expect(on).toBe(VIDEO_C)
    expect(currentAddress()).toBe(`/watch/${VIDEO_C}`)
    expect(usePartyStore.getState().mine?.item.id).toBe(VIDEO_C)
    expect(posts('/party/p1/leave')).toEqual([])
    expect(findButton('Watch together')).toBeDefined()
  })

  it('is followed by everyone else, on the same player', async () => {
    await openIn({}, { hostId: 'm2' })
    const before = video()
    await news({ phase: 'gathering' }, onVideo(VIDEO_B, { hostId: 'm2' }))
    await tick(600)
    expect(currentAddress()).toBe(`/watch/${VIDEO_B}`)
    expect(video()).toBe(before)
    expect(moved()).toEqual([])
    expect(posts('/party/p1/leave')).toEqual([])
    expect(posts('/queue')).toEqual([])
  })

  it('that a follower can\'t play leaves the others going', async () => {
    server.fail[`GET /stream/${VIDEO_B}`] = { status: 400, data: { error: 'video_unavailable', message: 'This video is private' } }
    await openIn({}, { hostId: 'm2' })
    await news({ phase: 'gathering' }, onVideo(VIDEO_B, { hostId: 'm2' }))
    await tick(6_000)
    expect(lastOf(reports())).toMatchObject({ status: 'away' })
    expect(posts('/party/p1/leave')).toEqual([])
  })

  it('that is live asks the host first', async () => {
    server.streams[VIDEO_B].isLive = true
    await openIn()
    await goTo(`/watch/${VIDEO_B}`)
    expect(document.body.textContent).toContain("This can't be watched together. Leave the party?")
    expect(moved()).toEqual([])
    await act(async () => [...document.body.querySelectorAll('button')].find(b => b.textContent === 'Stay')!.click())
    await settle()
    expect(currentAddress()).toBe(`/watch/${VIDEO_A}`)
    expect(usePartyStore.getState().mine?.id).toBe('p1')
  })

  it('a new host doesn\'t count down for a video that had already ended', async () => {
    useAppStore.setState({ autoplay: true })
    server.streams[VIDEO_A].relatedVideos = [related(VIDEO_B)]
    await openIn(playing(99), { hostId: 'm2' })
    await videoEnds()
    // Now this device is the host
    await news({ position: 100 })
    expect(text()).not.toContain('Up next ·')
  })
})

describe('the host\'s countdown', () => {
  it('passes over an unavailable suggestion and takes everyone to the one behind it', async () => {
    useAppStore.setState({ autoplay: true })
    server.streams[VIDEO_A].relatedVideos = [related(VIDEO_B), related(VIDEO_C)]
    server.fail[`GET /stream/${VIDEO_B}`] = { status: 400, data: { error: 'video_unavailable', message: 'This video is private' } }
    await openIn(playing(99))
    await videoEnds()
    for (let second = 0; second < 6; second++) await tick(1_000)
    await settle()
    expect(currentAddress()).toBe(`/watch/${VIDEO_C}`)
    expect(posts('/party/p1/video')).toEqual([expect.objectContaining({ from: VIDEO_A, item: expect.objectContaining({ id: VIDEO_C }) })])
    expect(posts('/party/p1/leave')).toEqual([])
  })

  it('runs as usual and takes everyone to the next video', async () => {
    useAppStore.setState({ autoplay: true })
    server.streams[VIDEO_A].relatedVideos = [related(VIDEO_B)]
    await openIn(playing(99))
    await videoEnds()
    expect(text()).toContain('Up next ·')
    for (let second = 0; second < 6; second++) await tick(1_000)
    expect(currentAddress()).toBe(`/watch/${VIDEO_B}`)
    expect(posts('/party/p1/video')).toEqual([expect.objectContaining({ from: VIDEO_A })])
  })
})

describe('starting one', () => {
  it('asks first, then starts where the video is', async () => {
    await open()
    await fire('loadedmetadata')
    setMedia(video(), { currentTime: 42 })
    now = view({ position: 42 })
    await click('Watch together')
    expect(text() + document.body.textContent).toContain('Everyone with a profile on this server will see your name')
    await click('Start party')
    expect(posts('/party')).toEqual([{
      deviceId: 'this-device', position: 42,
      item: { kind: 'youtube', id: VIDEO_A, title: `Title ${VIDEO_A}`, duration: 100 },
    }])
    expect(usePartyStore.getState().mine?.id).toBe('p1')
    expect(findButton('Watch together')!.className).toContain('bg-red-600')
  })
})
