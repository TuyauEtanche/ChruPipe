// @vitest-environment jsdom
// Where the watch page resumes and what it saves today (#108, step 9.1)
import {
  VIDEO_A, fire, lastOf, open, playTo, requests, server, setupWatchHarness, video,
} from './watchHarness'
import { describe, expect, it } from 'vitest'
import { useConnectStore } from '../../../connect/useConnectStore'
import type { HistoryModel } from '../../../types'

setupWatchHarness()

const watched = (seconds: number) => [{ id: 1, videoId: VIDEO_A, watchedSeconds: seconds, duration: 100 } as HistoryModel]
const handedOver = () => useConnectStore.setState({ pendingLoad: { videoId: VIDEO_A, position: 20, play: true } })

describe('position', () => {
  it('resumes where History says', async () => {
    server.history = watched(50)
    await open()
    await fire('loadedmetadata')
    expect(video().currentTime).toBe(50)
  })

  it('starts at ?t= rather than the History position', async () => {
    server.history = watched(50)
    await open(`/watch/${VIDEO_A}?t=70`)
    await fire('loadedmetadata')
    expect(video().currentTime).toBe(70)
  })

  it('starts at the position handed over from another device, over ?t= and History', async () => {
    server.history = watched(50)
    handedOver()
    await open(`/watch/${VIDEO_A}?t=70`)
    await fire('loadedmetadata')
    await fire('canplay')
    expect(video().currentTime).toBe(20)
    expect(video().paused).toBe(false)
  })

  it('adds the video to History and saves the progress every 5 seconds and on pause', async () => {
    await open()
    expect(requests('POST', '/history').map(r => r.data)).toEqual([
      expect.objectContaining({ videoId: VIDEO_A, watchedSeconds: -1 }),
    ])
    await fire('loadedmetadata')
    await playTo(25)
    expect(lastOf(requests('POST', '/history'))?.data).toMatchObject({ videoId: VIDEO_A, watchedSeconds: 25 })

    video().currentTime = 27
    await fire('pause')
    expect(lastOf(requests('POST', '/history'))?.data).toMatchObject({ watchedSeconds: 27 })
  })
})
