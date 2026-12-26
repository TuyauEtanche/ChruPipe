import { content } from '../content'
import { test, expect } from '../lib/fixtures'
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

// The one test that goes on to YouTube's own first suggestion. YouTube offering a video that it then refuses is
// not the app failing to move on (#267 is that the app stops there), so that one case reads "not checked".
test('Up next starts the next video', async ({ page, seen }) => {
  page.on('response', async response => {
    // The app asks for a video by its id, or by its address: /api/stream?url=…
    const { pathname, searchParams } = new URL(response.url())
    const id = searchParams.get('url')?.match(/[?&]v=([^&]+)/)?.[1] ?? pathname.match(/\/api\/stream\/([^/]+)$/)?.[1]
    if (!pathname.startsWith('/api/stream') || !id || id === content.video || response.status() !== 400) return
    const answer = await response.text().catch(() => '')
    if (/Failed to extract stream.*\b(not available|unavailable)\b/is.test(answer)) seen.youtube.push(`the suggested video ${id} is unavailable`)
  })
  await page.goto(`/watch/${content.video}`)
  await expectPlaying(page, { video: true })
  await page.evaluate(() => {
    const video = document.querySelector('video')!
    video.currentTime = video.duration - 5
  })
  await expect(page).not.toHaveURL(new RegExp(content.video), { timeout: 40_000 })
  await expectPlaying(page, { video: true })
})
