/** A song or episode playing on one device, seen and controlled from another (#162) */
import type { Page } from '@playwright/test'
import { content } from '../content'
import { test, expect, api } from '../lib/fixtures'
import { playSongList } from '../lib/app'
import { expectPlaying, expectSound, media } from '../lib/media'

/** The bar for the other device's song or episode */
const soundBar = (page: Page) => page.getByRole('button', { name: /on .+\. Open Devices$/ })

const silent = (page: Page, message: string) =>
  expect.poll(() => media(page), { message, timeout: 10_000 }).toBeNull()

test('a song is shown on a second device, which pauses, plays and moves it', async ({ page, newDevice }) => {
  await playSongList(page, 1)
  const second = await newDevice()
  await second.goto('/music')
  const bar = soundBar(second)
  await expect(bar).toContainText(content.songs[0].title)

  await bar.getByRole('button', { name: 'Pause', exact: true }).click()
  await silent(page, 'the first device did not pause')
  await bar.getByRole('button', { name: 'Play', exact: true }).click()
  await expectSound(page)

  await bar.click()
  const slider = second.getByRole('dialog', { name: 'Connect' }).getByRole('slider', { name: 'Position' })
  await slider.fill('150')
  await slider.dispatchEvent('pointerup')
  await expect.poll(async () => (await media(page))?.time ?? 0, { message: 'the song did not move', timeout: 10_000 })
    .toBeGreaterThan(149)
})

test('a video on one device and a song on another both go on playing', async ({ page, newDevice }) => {
  await playSongList(page, 1)
  const second = await newDevice()
  await second.goto(`/watch/${content.video}`)
  await expectPlaying(second, { video: true })
  await page.waitForTimeout(10_000)
  await expectPlaying(page)
  await expectPlaying(second, { video: true })
})

test('a phone that lost its live connection is still shown, and can be paused', async ({ page, context, newDevice }) => {
  await page.addInitScript(() => {
    const Real = window.EventSource
    const streams: EventSource[] = []
    ;(window as unknown as { __streams: EventSource[] }).__streams = streams
    window.EventSource = class extends Real {
      constructor(url: string | URL, options?: EventSourceInit) {
        super(url, options)
        streams.push(this)
      }
    }
  })
  await playSongList(page, 1)
  const second = await newDevice()
  await second.goto('/music')
  const bar = soundBar(second)
  await expect(bar).toContainText(content.songs[0].title)

  await page.route('**/api/connect/events*', route => route.abort())
  await page.evaluate(() => (window as unknown as { __streams: EventSource[] }).__streams.forEach(s => s.close()))
  // Past the 30 s a device that stopped reporting would be kept for
  await page.waitForTimeout(35_000)
  await expect(bar).toContainText(content.songs[0].title)
  await bar.getByRole('button', { name: 'Pause', exact: true }).click()
  await silent(page, 'the command did not reach the device without a stream')

  await page.unroute('**/api/connect/events*')
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect.poll(async () => {
    const { devices } = await api<{ devices: { audio: unknown; away: boolean }[] }>(context.request, 'GET', '/connect')
    return devices.find(d => d.audio)?.away
  }, { message: 'the first device is still away', timeout: 20_000 }).toBe(false)
})

test('an episode is shown, paused and played from a second device', { tag: '@full' }, async ({ page, context, newDevice }) => {
  const follow = await api<{ show: { id: number } }>(context.request, 'POST', '/podcasts/subscriptions', { url: content.podcastUrl, override: true })
  await page.goto(`/music/podcast/${follow.show.id}`)
  await page.locator('main').getByRole('button', { name: /^Play / }).first().click({ timeout: 60_000 })
  await expectPlaying(page)
  const second = await newDevice()
  await second.goto('/music')
  const bar = soundBar(second)

  await bar.getByRole('button', { name: 'Pause', exact: true }).click()
  await silent(page, 'the episode did not pause')
  await bar.getByRole('button', { name: 'Play', exact: true }).click()
  await expectSound(page)
})
