// Autoplay browser smoke (#139): "Up next" must show after every video, not only the first one, in the page and in
// fullscreen. API mocked with page.route; needs only `pnpm vite --port 5199` (see README.md).
import { launch, APP, check, failed, until } from './harness.mjs'

const IDS = ['aaaaaaaaaa1', 'aaaaaaaaaa2', 'aaaaaaaaaa3', 'aaaaaaaaaa4']
const video = id => ({ id, title: `Video ${id}`, uploader: 'Chan', uploaderUrl: '', duration: 120, viewCount: 1, uploadDate: '', thumbnailUrl: '', url: `https://www.youtube.com/watch?v=${id}`, service: 'youtube' })
const stream = id => ({ ...video(id), videoStreams: [], audioStreams: [], subtitles: [], hlsUrl: `https://example.com/${id}.m3u8`, relatedVideos: [video(IDS[IDS.indexOf(id) + 1] ?? IDS[0])] })

const mock = page => page.route('**/api/**', async route => {
  const url = new URL(route.request().url())
  if (!url.pathname.startsWith('/api/')) return route.continue()
  const json = b => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(b) })
  if (url.pathname === '/api/auth/status') return json({ needsSetup: false, user: { id: 1, username: 'tester', isAdmin: true, createdAt: '', canDownload: true, downloadQuotaMb: null, passwordChangeRequired: false } })
  // Left unanswered: a failed playlist would fall back to a plain file and rebuild the player, hiding the bug
  if (url.pathname.startsWith('/api/proxy')) return
  const id = IDS.find(i => decodeURIComponent(url.href).includes(i))
  if (url.pathname.startsWith('/api/stream') && id) {
    await new Promise(r => setTimeout(r, 300)) // the page shows its loading state between two videos
    return json(stream(id))
  }
  if (url.pathname === '/api/comments') return json({ videoId: '', comments: [] })
  return json([])
})

const browser = await launch()
for (const fullscreen of [false, true]) {
  console.log(`\n== ${fullscreen ? 'fullscreen' : 'page'}`)
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage()
  await mock(page)
  await page.goto(`${APP}/watch/${IDS[0]}`)
  await page.locator('video').waitFor({ state: 'attached', timeout: 8000 })
  if (fullscreen) await page.getByRole('button', { name: /full ?screen/i }).first().click()
  for (let i = 0; i < 3; i++) {
    await until(async () => page.url().includes(IDS[i]) && await page.locator('video').count() === 1, 8000)
    await page.waitForTimeout(300)
    await page.locator('video').evaluate(v => v.dispatchEvent(new Event('ended')))
    const dialog = page.getByRole('dialog', { name: 'Up next' })
    const shown = await dialog.waitFor({ timeout: 2000 }).then(() => true, () => false)
    check(`video ${i + 1} ends: Up next offers video ${i + 2}`, shown && (await dialog.innerText()).includes(IDS[i + 1]))
    if (!shown) break
    if (fullscreen) check('still fullscreen', await page.evaluate(() => Boolean(document.fullscreenElement)))
    // Not clicked: the countdown itself moves on
    await until(async () => page.url().includes(IDS[i + 1]), 8000)
  }
}
await browser.close()
process.exit(failed() ? 1 : 0)
