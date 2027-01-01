/** Watching together: two devices of the test profile in one watch party (#323) */
import type { Page } from '@playwright/test'
import { content } from '../content'
import { test, expect } from '../lib/fixtures'
import { goInApp, pauseVideo, resumeVideo } from '../lib/app'
import { expectPlaying, media } from '../lib/media'

const line = (page: Page) => page.getByRole('status').filter({ hasText: /^(Watching with|Starting…|Waiting for|.+ stepped away)/ })
const sheet = (page: Page) => page.getByRole('dialog', { name: 'Watch together' })

/** Where the page's <video> is, playing or not */
const place = (page: Page) => page.locator('video').evaluate(v => (v as HTMLVideoElement).currentTime)
const stopped = (page: Page) => expect.poll(() => media(page), { message: 'it is still playing' }).toBeNull()

const together = (page: Page) => expectPlaying(page, { video: true })

/** How far apart the two are, in seconds. Read at once, so that both have moved as long. */
async function apart(first: Page, second: Page) {
  const [a, b] = await Promise.all([place(first), place(second)])
  return Math.abs(a - b)
}
const close = (first: Page, second: Page) =>
  expect.poll(() => apart(first, second), { message: 'the two are more than a second apart', timeout: 30_000 }).toBeLessThan(1)

/** The first device starts a party on a video, the second comes in by the invite, and play is pressed */
async function party(page: Page, second: Page) {
  await second.goto('/')
  await page.goto(`/watch/${content.video}`)
  await expectPlaying(page, { video: true })
  await page.getByRole('button', { name: 'Watch together' }).click()
  await sheet(page).getByRole('button', { name: 'Start party' }).click()
  await stopped(page)
  await second.getByRole('region', { name: 'Watch party' }).getByRole('button', { name: 'Join' }).click()
  await expect(line(second)).toBeVisible()
  await resumeVideo(page)
  await together(page)
  await together(second)
}

/** Ends the party from the first device, so that none is left for the next test */
async function end(page: Page) {
  await page.getByRole('button', { name: 'Watch together' }).click()
  await sheet(page).getByRole('button', { name: 'End for everyone' }).click()
}

test('two devices watch together: start, pause, seek, play', async ({ page, newDevice }) => {
  const second = await newDevice()
  await party(page, second)
  await close(page, second)

  await pauseVideo(second)
  await stopped(page)
  await stopped(second)

  // Paused for both: a seek on the first moves both
  await page.keyboard.press('l')
  await page.keyboard.press('l')
  await page.keyboard.press('l')
  await expect.poll(() => place(second), { message: 'the seek did not reach the second device' }).toBeGreaterThan(25)
  await close(page, second)

  await resumeVideo(page)
  await together(page)
  await together(second)
  await close(page, second)
  await end(page)
})

test('one stepping away does not stop the other, and can come back', async ({ page, newDevice }) => {
  const second = await newDevice()
  await party(page, second)
  // As a call or headphones taken out would: nobody pressed anything
  await second.locator('video').evaluate(v => (v as HTMLVideoElement).pause())
  await expect(second.getByText('You dropped out of the party')).toBeVisible()
  await together(page)
  await second.getByRole('button', { name: 'Back to the party' }).click()
  await together(second)
  await close(page, second)

  await page.getByRole('button', { name: 'Watch together' }).click()
  await sheet(page).getByRole('button', { name: 'Leave' }).click()
  await together(second)
  await second.getByRole('button', { name: 'Watch together' }).click()
  await sheet(second).getByRole('button', { name: 'Leave' }).click()
})

test('the next video the host opens plays for both', async ({ page, newDevice }) => {
  const second = await newDevice()
  await party(page, second)
  // Inside the app: a page load would leave the party
  await goInApp(page, `/watch/${content.nextVideo}`)
  await expect(second).toHaveURL(new RegExp(content.nextVideo), { timeout: 30_000 })
  await together(page)
  await together(second)
  await close(page, second)
  await end(page)
})

test('they stay together over two minutes', { tag: '@full' }, async ({ page, newDevice }) => {
  test.setTimeout(240_000)
  const second = await newDevice()
  await party(page, second)
  await page.waitForTimeout(120_000)
  await close(page, second)
  await end(page)
})
