import { content } from '../content'
import { test, expect } from '../lib/fixtures'
import { playableSuggestion } from '../lib/app'
import { expectPlaying, expectSound, media } from '../lib/media'

test('a video plays, changes quality and keeps its place', async ({ page }) => {
  await page.goto(`/watch/${content.video}`)
  const before = await expectPlaying(page, { video: true })
  // A quality other than the one showing, so the switch can be seen in the picture's height
  const label = before.height === 360 ? '480p' : '360p'
  await page.getByRole('button', { name: label, exact: true }).click()
  await expect.poll(async () => (await media(page))?.height, { message: `${label} never showed`, timeout: 40_000 })
    .toBe(parseInt(label))
  await expectSound(page)
  const after = await expectPlaying(page, { video: true })
  expect(after.time, 'went back after the quality change').toBeGreaterThan(before.time - 5)
  expect(after.time, 'jumped after the quality change').toBeLessThan(before.time + 45)
})

test('Up next starts the next video', async ({ page }) => {
  await page.goto(`/watch/${content.video}`)
  await expectPlaying(page, { video: true })
  await playableSuggestion(page)
  await expectPlaying(page, { video: true })
  await page.evaluate(() => {
    const video = document.querySelector('video')!
    video.currentTime = video.duration - 5
  })
  await expect(page).not.toHaveURL(new RegExp(content.video), { timeout: 40_000 })
  await expectPlaying(page, { video: true })
})
