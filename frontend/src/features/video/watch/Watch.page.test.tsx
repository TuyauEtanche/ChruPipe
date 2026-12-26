// @vitest-environment jsdom
// The watch page around its player, as it behaves today (#108, step 9.1)
import {
  VIDEO_A, VIDEO_B, click, findButton, goTo, open, page, playTo, requests, server, setupWatchHarness, text, videoElement,
} from './watchHarness'
import { describe, expect, it, vi } from 'vitest'
import { useAppStore } from '../../../store/useAppStore'

setupWatchHarness()

/** The element that goes fullscreen (the sideways mark of #220 is on it too) */
const shell = () => page().querySelector<HTMLElement>('.z-\\[100\\]')

describe('page', () => {
  it('keeps the same fullscreen element while the next video loads', async () => {
    await open()
    await click('Full screen')
    const before = shell()
    expect(before).not.toBeNull()

    server.hold.add(`/stream/${VIDEO_B}`)
    await goTo(`/watch/${VIDEO_B}`)
    expect(text()).toContain('Loading video...')
    expect(videoElement()?.getAttribute('src')).toBeNull()
    expect(shell()).toBe(before)

    await server.release(`/stream/${VIDEO_B}`)
    expect(videoElement()).not.toBeNull()
    expect(shell()).toBe(before)
  })

  it('shows a loading screen until the video arrives', async () => {
    server.hold.add(`/stream/${VIDEO_A}`)
    await open()
    expect(text()).toBe('Loading video...')
    await server.release(`/stream/${VIDEO_A}`)
    expect(videoElement()).not.toBeNull()
  })

  it('offers to try again when the video cannot be loaded', async () => {
    server.fail[`GET /stream/${VIDEO_A}`] = { status: 500 }
    await open()
    expect(text()).toContain('Could not load video.')
    delete server.fail[`GET /stream/${VIDEO_A}`]
    await click('Try Again')
    expect(videoElement()).not.toBeNull()
  })

  it('gives the reason without a retry when the video is unavailable', async () => {
    server.fail[`GET /stream/${VIDEO_A}`] = { status: 404, data: { error: 'video_unavailable', message: 'Video is private.' } }
    await open()
    expect(text()).toContain('Video is private.')
    expect(findButton('Try Again')).toBeUndefined()
  })

  it('says when the address has no video', async () => {
    await open('/watch')
    expect(text()).toContain('No video URL provided.')
  })

  it('saves to Watch later and subscribes', async () => {
    await open()
    await click('Save to Watch later')
    expect(requests('POST', '/watchlist').map(r => r.data)).toEqual([expect.objectContaining({ videoId: VIDEO_A })])
    await click('Subscribe')
    expect(requests('POST', '/subscriptions').map(r => r.data))
      .toEqual([expect.objectContaining({ channelId: 'https://youtube.com/channel/UC1' })])
  })
})

describe('page actions', () => {
  it('removes from Watch later and unsubscribes', async () => {
    server.watchlist = [{ id: 3, videoId: VIDEO_A }]
    server.subscriptions = [{ id: 5, channelId: 'https://youtube.com/channel/UC1' }]
    await open()
    await click('Remove from Watch later')
    expect(requests('DELETE', '/watchlist/3')).toHaveLength(1)
    await click('Subscribed')
    expect(requests('DELETE', '/subscriptions/5')).toHaveLength(1)
  })

  it('counts the segments SponsorBlock skipped', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(
      [{ segment: [10, 20], category: 'sponsor', actionType: 'skip', UUID: 'u1' }]))))
    useAppStore.setState({ sponsorBlockEnabled: true })
    await open()
    await playTo(12)
    expect(text()).toContain('SponsorBlock (1)')
  })
})
