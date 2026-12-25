import { content } from '../content'
import { test, expect } from '../lib/fixtures'
import { expectPlaying, media } from '../lib/media'

test('a video plays, changes quality and keeps its place', async ({ page }) => {
  await page.goto(`/watch/${content.video}`)
  const before = await expectPlaying(page, { video: true })
  const other = page.getByRole('button', { name: /^(360|480)p$/ }).first()
  const label = await other.innerText()
  await other.click()
  await expect.poll(async () => (await media(page))?.width ?? 0, { message: `${label} never showed` }).toBeGreaterThan(0)
  const after = await expectPlaying(page, { video: true })
  expect(after.time, 'went back after the quality change').toBeGreaterThan(before.time - 5)
  expect(after.time, 'jumped after the quality change').toBeLessThan(before.time + 45)
})

test('Audio only on and off keeps playing', async ({ page }) => {
  await page.goto(`/watch/${content.video}`)
  const before = await expectPlaying(page, { video: true })
  const audioOnly = page.getByRole('button', { name: 'Background audio only' })
  await audioOnly.click()
  const sound = await expectPlaying(page)
  expect(sound.time).toBeGreaterThan(before.time - 5)
  await audioOnly.click()
  const after = await expectPlaying(page, { video: true })
  expect(after.time).toBeGreaterThan(sound.time - 5)
})

test('Up next starts the next video', async ({ page }) => {
  await page.goto(`/watch/${content.video}`)
  await expectPlaying(page, { video: true })
  await page.evaluate(() => {
    const video = document.querySelector('video')!
    video.currentTime = video.duration - 5
  })
  await expect(page).not.toHaveURL(new RegExp(content.video), { timeout: 40_000 })
  await expectPlaying(page, { video: true })
})
