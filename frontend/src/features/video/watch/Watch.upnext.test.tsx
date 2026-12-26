// @vitest-environment jsdom
// What the watch page offers when a video ends today (#108, step 9.1)
import {
  VIDEO_A, VIDEO_B, VIDEO_C, byTap, click, currentAddress, findButton, fire, goTo, hls, manifestParsed, open, page,
  playLikeIphone,
  playTo, queryClient, related, requests, server, settle, setupWatchHarness, streamFor, text, tick, video, videoEnds,
} from './watchHarness'
import { describe, expect, it } from 'vitest'
import { useAppStore } from '../../../store/useAppStore'
import { hideVideo } from '../../../videoMenu/hiddenVideos'
import { act } from 'react'
import { saveContext } from '../playlist/playlistContext'
import type { ConnectVideo } from '../../../connect/types'
import type { HistoryModel } from '../../../types'

setupWatchHarness()

const VIDEO_D = 'ddddddddddd'
const connectVideo = (videoId: string): ConnectVideo =>
  ({ videoId, url: '', title: `Title ${videoId}`, uploader: 'Uploader', thumbnailUrl: '', duration: 100 })
const queued = (videoId: string) => [{ id: 7, video: connectVideo(videoId) }]
const playlist = (...ids: string[]) =>
  saveContext({ id: 'PL1', title: 'My list', uploader: 'Uploader', videos: ids.map(connectVideo) })
const withRelated = (...ids: string[]) => {
  server.streams[VIDEO_A] = streamFor(VIDEO_A, { relatedVideos: ids.map(related) })
}
const overlay = () => page().querySelector('[role="dialog"][aria-label="Up next"]')
/** The 5 second countdown, one second at a time as the overlay re-arms its timer */
async function countDown() {
  for (let second = 0; second < 5; second++) await tick(1000)
  await tick(20)
}

describe('up next', () => {
  it('plays the queued video first and takes it off the queue', async () => {
    withRelated(VIDEO_C)
    playlist(VIDEO_A, VIDEO_D)
    server.queue = queued(VIDEO_B)
    await open(`/watch/${VIDEO_A}?list=PL1&index=0`)
    await videoEnds()
    expect(overlay()?.textContent).toContain('Next in your queue · in 5s')
    expect(overlay()?.textContent).toContain(`Title ${VIDEO_B}`)
    await countDown()
    expect(currentAddress()).toBe(`/watch/${VIDEO_B}?list=PL1&index=0&resume=1`)
    expect(requests('DELETE', '/queue/7')).toHaveLength(1)
  })

  it('then the next video of the playlist, even with autoplay off', async () => {
    withRelated(VIDEO_C)
    playlist(VIDEO_A, VIDEO_B)
    useAppStore.setState({ autoplay: false })
    await open(`/watch/${VIDEO_A}?list=PL1&index=0`)
    await videoEnds()
    expect(overlay()?.textContent).toContain(`Title ${VIDEO_B}`)
    await countDown()
    expect(currentAddress()).toBe(`/watch/${VIDEO_B}?list=PL1&index=1`)
  })

  it('otherwise a related video, skipping hidden ones', async () => {
    withRelated(VIDEO_B, VIDEO_C)
    server.hiddenIds = [VIDEO_B]
    await open()
    await videoEnds()
    expect(overlay()?.textContent).toContain(`Title ${VIDEO_C}`)
    await countDown()
    expect(currentAddress()).toBe(`/watch/${VIDEO_C}`)
  })

  it('skips a related video that was already watched', async () => {
    withRelated(VIDEO_B, VIDEO_C)
    server.history = [{ id: 1, videoId: VIDEO_B, watchedSeconds: 99, duration: 100 } as HistoryModel]
    await open()
    await videoEnds()
    expect(overlay()?.textContent).toContain(`Title ${VIDEO_C}`)
  })

  it('carries on with the playlist after a queued video that interrupted it', async () => {
    playlist(VIDEO_A, VIDEO_C)
    await open(`/watch/${VIDEO_B}?list=PL1&index=0&resume=1`)
    await videoEnds()
    await click('Play now')
    expect(currentAddress()).toBe(`/watch/${VIDEO_C}?list=PL1&index=1`)
  })

  it('removes the offer when another video is opened', async () => {
    withRelated(VIDEO_B)
    await open()
    await videoEnds()
    expect(overlay()).not.toBeNull()
    await goTo(`/watch/${VIDEO_C}`)
    expect(overlay()).toBeNull()
  })

  /** The video is hidden from somewhere else in the app (a card's menu) */
  async function hide(videoId: string) {
    server.hiddenIds = [videoId]
    await act(async () => { await hideVideo(queryClient, related(videoId)) })
    await tick(20)
  }

  it('drops a related video that gets hidden during the countdown', async () => {
    withRelated(VIDEO_B)
    await open()
    await videoEnds()
    await hide(VIDEO_B)
    expect(overlay()).toBeNull()
  })

  for (const from of ['queue', 'playlist'] as const) {
    it(`keeps a video from the ${from} even when it gets hidden`, async () => {
      if (from === 'queue') server.queue = queued(VIDEO_B)
      else playlist(VIDEO_A, VIDEO_B)
      await open(from === 'queue' ? `/watch/${VIDEO_A}` : `/watch/${VIDEO_A}?list=PL1&index=0`)
      await videoEnds()
      await hide(VIDEO_B)
      expect(overlay()?.textContent).toContain(`Title ${VIDEO_B}`)
    })
  }

  it('keeps the place in the playlist when a queued video interrupts its middle', async () => {
    playlist(VIDEO_C, VIDEO_A, VIDEO_D)
    server.queue = queued(VIDEO_B)
    await open(`/watch/${VIDEO_A}?list=PL1&index=1`)
    await videoEnds()
    await click('Play now')
    expect(currentAddress()).toBe(`/watch/${VIDEO_B}?list=PL1&index=1&resume=1`)
  })

  it('goes away on Cancel and on playing again', async () => {
    withRelated(VIDEO_B)
    await open()
    await videoEnds()
    await click('Cancel')
    expect(overlay()).toBeNull()

    await videoEnds()
    expect(overlay()).not.toBeNull()
    await fire('play')
    expect(overlay()).toBeNull()
    await countDown()
    expect(currentAddress()).toBe(`/watch/${VIDEO_A}`)
  })

  // Today's behaviour, not what the code comment in Watch.tsx says ("seeking back or playing again dismisses"):
  // only playing again is listened for, so seeking back alone leaves the countdown running.
  it('stays when the person only seeks back', async () => {
    withRelated(VIDEO_B)
    await open()
    await videoEnds()
    await playTo(10)
    await fire('seeked')
    expect(overlay()).not.toBeNull()
  })

  it('offers nothing with autoplay off and no queue or playlist', async () => {
    withRelated(VIDEO_B)
    useAppStore.setState({ autoplay: false })
    await open()
    await videoEnds()
    expect(overlay()).toBeNull()
    expect(findButton('Play now')).toBeUndefined()
  })

  it('is still offered on a second HLS video in a row', async () => {
    withRelated(VIDEO_B)
    server.streams[VIDEO_B] = streamFor(VIDEO_B, { relatedVideos: [related(VIDEO_C)] })
    await open()
    await manifestParsed()
    await goTo(`/watch/${VIDEO_B}`)
    await manifestParsed()
    expect(hls().attachMedia).toHaveBeenCalledWith(video())
    expect(text()).toContain(`Title ${VIDEO_B}`)
    await videoEnds()
    expect(overlay()?.textContent).toContain(`Title ${VIDEO_C}`)
  })
})

describe('playlist, chapters and what is offered', () => {
  it('takes the playlist order from the server when this browser has no copy', async () => {
    server.playlists.PL1 = { id: 'PL1', title: 'My list', uploader: 'Uploader', videos: [VIDEO_A, VIDEO_B].map(connectVideo) }
    await open(`/watch/${VIDEO_A}?list=PL1&index=0`)
    expect(text()).toContain('My list · Uploader · 1/2')
  })

  it('leaves hidden videos and Shorts out of Related, and offers no Short next', async () => {
    server.streams[VIDEO_A] = streamFor(VIDEO_A, {
      relatedVideos: [{ ...related(VIDEO_B), isShort: true }, related(VIDEO_C), related(VIDEO_D)],
    })
    server.hiddenIds = [VIDEO_C]
    useAppStore.setState({ hideShorts: true })
    await open()
    expect(text()).not.toContain(`Title ${VIDEO_B}`)
    expect(text()).not.toContain(`Title ${VIDEO_C}`)
    expect(text()).toContain(`Title ${VIDEO_D}`)
    await videoEnds()
    expect(overlay()?.textContent).toContain(`Title ${VIDEO_D}`)
  })

  it('jumps to a chapter and marks where playback is', async () => {
    server.streams[VIDEO_A] = streamFor(VIDEO_A, {
      chapters: [{ title: 'Intro', start: 0 }, { title: 'Second', start: 50 }],
    })
    await open()
    const header = () => page().querySelector<HTMLButtonElement>('button[aria-expanded]')!
    expect(header().textContent).toContain('· Intro')
    await playTo(60)
    expect(header().textContent).toContain('· Second')
    await playTo(5)
    await act(async () => header().click())
    await click('0:50Second')
    expect(video().currentTime).toBe(50)
    expect(video().paused).toBe(false)
  })
})

describe('a suggestion that cannot be played (#267)', () => {
  const VIDEO_E = 'eeeeeeeeeee'
  const NOTE = "Skipped a video that isn't available."
  const unavailable = { status: 400, data: { error: 'video_unavailable', message: "This video isn't available." } }
  /** Each move to another suggestion renders only once React's act() ends, so each needs its own */
  const hops = async () => { await settle(); await settle() }
  const cannotPlay = (...ids: string[]) => ids.forEach(id => { server.fail[`GET /stream/${id}`] = unavailable })
  /** VIDEO_A ends and the countdown to its first suggestion runs out */
  async function autoplay(...suggestions: string[]) {
    withRelated(...suggestions)
    for (const id of suggestions) server.streams[id] = streamFor(id)
    await open()
    await videoEnds()
    await countDown()
  }

  it('is skipped for the next one, on the same <video>, with a short note', async () => {
    cannotPlay(VIDEO_B)
    withRelated(VIDEO_B, VIDEO_C)
    playLikeIphone()
    await open()
    const element = video()
    await byTap(async () => { await element.play() })
    await videoEnds()
    await countDown()
    expect(currentAddress()).toBe(`/watch/${VIDEO_C}`)
    expect(video()).toBe(element)
    await manifestParsed()
    expect(element.paused).toBe(false)
    expect(text()).toContain(NOTE)
  })

  it('stops after three suggestions and shows why', async () => {
    cannotPlay(VIDEO_B, VIDEO_C, VIDEO_D)
    await autoplay(VIDEO_B, VIDEO_C, VIDEO_D, VIDEO_E)
    await hops()
    expect(currentAddress()).toBe(`/watch/${VIDEO_D}`)
    expect(text()).toContain("This video isn't available.")
    expect(requests('GET', `/stream/${VIDEO_E}`)).toHaveLength(0)
  })

  it('plays the third one when the first two cannot be played', async () => {
    cannotPlay(VIDEO_B, VIDEO_C)
    await autoplay(VIDEO_B, VIDEO_C, VIDEO_D)
    await hops()
    expect(currentAddress()).toBe(`/watch/${VIDEO_D}`)
    expect(text()).toContain(`Title ${VIDEO_D}`)
  })

  for (const status of [403, 429, 500]) {
    it(`is not skipped on a ${status}`, async () => {
      server.fail[`GET /stream/${VIDEO_B}`] = { status }
      await autoplay(VIDEO_B, VIDEO_C)
      expect(currentAddress()).toBe(`/watch/${VIDEO_B}`)
      expect(text()).toContain('Could not load video.')
    })
  }

  it('is not skipped when the person opens it', async () => {
    cannotPlay(VIDEO_B)
    withRelated(VIDEO_B, VIDEO_C)
    await open()
    await goTo(`/watch/${VIDEO_B}`)
    expect(currentAddress()).toBe(`/watch/${VIDEO_B}`)
    expect(text()).toContain("This video isn't available.")
  })
})
