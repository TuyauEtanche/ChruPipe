import type { Page } from '@playwright/test'
import { content } from '../content'
import { test, expect, api } from '../lib/fixtures'
import { queueNextVideo } from '../lib/app'
import { expectPlaying, expectSound, media } from '../lib/media'

test('a video moves to a second device and back', async ({ page, newDevice }) => {
  const second = await newDevice()
  await second.goto('/')
  await page.goto(`/watch/${content.video}`)
  await expectPlaying(page, { video: true })
  await page.getByRole('button', { name: 'Play on another device' }).click()
  const picker = page.getByRole('dialog', { name: 'Choose a device' })
  await picker.getByRole('button').filter({ hasText: 'Connected' }).first().click()

  await expectPlaying(second, { video: true })
  await expectSound(second)
  // Only the remote card has this button (the bar at the bottom also says "Playing on …")
  const takeBack = page.getByRole('button', { name: 'Play here instead' })
  await expect(takeBack).toBeVisible()
  await takeBack.click()
  await expectPlaying(page, { video: true })
  await expectSound(page)
  await expect.poll(() => media(second), { message: 'the second device is still playing' }).toBeNull()
  await expect(takeBack).toBeHidden()
})

test("the remote's buttons act on the other device", { tag: '@full' }, async ({ page, newDevice }) => {
  await queueNextVideo(page)
  const second = await newDevice()
  await second.goto('/')
  await page.goto(`/watch/${content.video}`)
  await expectPlaying(page, { video: true })
  await page.getByRole('button', { name: 'Play on another device' }).click()
  await page.getByRole('dialog', { name: 'Choose a device' }).getByRole('button').filter({ hasText: 'Connected' }).first().click()
  await expectPlaying(second, { video: true })
  const remote = page.getByRole('main')

  await remote.getByRole('button', { name: 'Pause', exact: true }).click()
  await expect.poll(() => media(second), { message: 'the other device did not pause' }).toBeNull()
  await remote.getByRole('button', { name: 'Play', exact: true }).click()
  await expectPlaying(second, { video: true })

  // Within 5 seconds: playing alone gets no further than that, so only the button explains the jump
  const at = async () => (await media(second))?.time ?? NaN
  let from = await at()
  await remote.getByRole('button', { name: 'Forward 10 seconds' }).click()
  await expect.poll(async () => await at() - from, { message: 'the other device did not move', timeout: 5000, intervals: [250] }).toBeGreaterThan(9)
  from = await at()
  await remote.getByRole('button', { name: 'Back 10 seconds' }).click()
  await expect.poll(async () => await at() - from, { message: 'the other device did not move back', timeout: 5000, intervals: [250] }).toBeLessThan(-5)

  await remote.getByRole('button', { name: /^Next: / }).click()
  await expect(second).toHaveURL(new RegExp(content.nextVideo), { timeout: 40_000 })
  await expectPlaying(second, { video: true })
})

/** Stands in for the Switch app: connects as a TV and only reports, as the app does. Returns what it is told to load. */
async function pretendTv(page: Page) {
  await page.goto('/')
  await page.evaluate(() => {
    const loads: { position?: number; video: { videoId: string } }[] = []
    ;(window as unknown as { __loads: typeof loads }).__loads = loads
    const stream = new EventSource('/api/connect/events?deviceId=e2e-tv-0001&name=E2E%20TV&kind=tv')
    ;(window as unknown as { __tv: EventSource }).__tv = stream
    stream.addEventListener('command', event => {
      const command = JSON.parse((event as MessageEvent<string>).data)
      if (command.type === 'load') loads.push(command)
    })
    return new Promise(resolve => stream.addEventListener('open', resolve, { once: true }))
  })
  return () => page.evaluate(() => (window as unknown as { __loads: { position?: number; video: { videoId: string } }[] }).__loads)
}
const video = { videoId: content.video, title: 'e2e', uploader: 'e2e', thumbnailUrl: '', duration: 600 }
const watched = (seconds: number) => ({ ...video, watchedSeconds: seconds })

test('what a TV played is kept, also without a last word from it (#311)', async ({ context, newDevice }) => {
  const tv = await newDevice()
  await pretendTv(tv)
  await api(context.request, 'POST', '/history', watched(30))
  for (const position of [30, 35, 41]) {
    await api(context.request, 'POST', '/connect/state', {
      deviceId: 'e2e-tv-0001', takeOver: false, state: { video, position, playing: true },
    })
  }
  await tv.close()
  const history = await api<{ videoId: string; watchedSeconds: number }[]>(context.request, 'GET', '/history')
  expect(history.find(h => h.videoId === content.video)?.watchedSeconds).toBe(41)
})

test('a video sent to a TV before the page found its saved position starts there (#311)', async ({ page, context, newDevice }) => {
  const loads = await pretendTv(await newDevice())
  await api(context.request, 'POST', '/history', watched(47))
  // The page never learns where the video was left
  await page.route('**/api/history', route => route.request().method() === 'GET' ? undefined : route.continue())
  await page.goto(`/watch/${content.video}`)
  await page.getByRole('button', { name: 'Play on another device' }).click()
  await page.getByRole('dialog', { name: 'Choose a device' }).getByRole('button', { name: /E2E TV/ }).click()
  await expect.poll(async () => (await loads()).find(l => l.video.videoId === content.video)?.position,
    { message: 'the TV was not sent the saved position' }).toBeCloseTo(47, 0)
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})
