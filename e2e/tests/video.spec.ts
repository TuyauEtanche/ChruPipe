import { content } from '../content'
import { test, expect } from '../lib/fixtures'
import { toTheEnd } from '../lib/app'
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

// The one test that goes on to YouTube's own suggestions. The app passes over unavailable ones, three tried in all
// (#267), so only YouTube offering three that it then refuses reads "not checked".
test('Up next starts the next video', async ({ page, seen }) => {
  const unavailable = new Set<string>()
  page.on('response', async response => {
    // The app asks for a video by its id, or by its address: /api/stream?url=…
    const { pathname, searchParams } = new URL(response.url())
    const id = searchParams.get('url')?.match(/[?&]v=([^&]+)/)?.[1] ?? pathname.match(/\/api\/stream\/([^/]+)$/)?.[1]
    if (!pathname.startsWith('/api/stream') || !id || id === content.video || response.status() !== 400) return
    const answer = await response.text().catch(() => '')
    if (!answer.includes('"video_unavailable"')) return
    unavailable.add(id)
    if (unavailable.size === 3) seen.youtube.push(`three suggested videos are unavailable: ${[...unavailable].join(', ')}`)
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

// Dev's real answers, except that the first suggestion is one made up here and reported gone (#267)
test('Up next passes over a suggestion that is not available', async ({ page }) => {
  const gone = 'e2eGone0000'
  const idOf = (url: URL) => url.searchParams.get('url')?.match(/[?&]v=([^&]+)/)?.[1]
  const suggestion = (id: string) => ({
    id, url: `https://www.youtube.com/watch?v=${id}`, title: id, uploader: 'e2e', uploaderUrl: '', thumbnailUrl: '',
    duration: 100, viewCount: 0, uploadDate: '', service: 'youtube', isLive: false,
  })
  await page.route('**/api/stream?**', async route => {
    const id = idOf(new URL(route.request().url()))
    if (id === gone) {
      return route.fulfill({ status: 400, json: { error: 'video_unavailable', message: "This video isn't available." } })
    }
    if (id !== content.video) return route.continue()
    const response = await route.fetch()
    await route.fulfill({
      response,
      json: { ...await response.json() as object, relatedVideos: [suggestion(gone), suggestion(content.nextVideo)] },
    })
  })
  await page.goto(`/watch/${content.video}`)
  await expectPlaying(page, { video: true })
  await toTheEnd(page)
  await expect(page).toHaveURL(new RegExp(content.nextVideo), { timeout: 40_000 })
  await expectPlaying(page, { video: true })
  await expect(page.getByText("Skipped a video that isn't available.")).toBeVisible()
})
