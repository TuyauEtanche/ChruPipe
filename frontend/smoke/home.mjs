// Home keeps its place: feed refresh, reload, back from a video, failed page, profile switch.
// API is mocked with page.route, so only `pnpm vite --port 5199` is needed (see README.md).
import { launch, APP, check, failed, sleep, until } from './harness.mjs'

const vid = i => ({
  id: `v${i}`, title: `Video ${i}`, uploader: 'Chan', uploaderUrl: '', duration: 120, viewCount: 1, uploadDate: '',
  uploadDateTimestamp: Date.now() - 3_600_000, thumbnailUrl: '', url: `https://www.youtube.com/watch?v=v${i}`, service: 'youtube',
})

async function open(browser) {
  const s = { stamp: 1, user: 1, extra: [], removed: new Set(), failOffset: null, subsDelay: 0, calls: [] }
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  s.page = page
  s.errors = []
  page.on('pageerror', e => s.errors.push(e.message))
  await page.clock.install()
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url())
    if (!url.pathname.startsWith('/api/')) return route.continue()
    const path = url.pathname.slice(4)
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    if (path === '/auth/status') return json({ needsSetup: false, user: { id: s.user, username: 't', isAdmin: true, canDownload: true } })
    if (path === '/subscriptions') { await sleep(s.subsDelay); return json([{ id: 1, channelName: 'Chan', channelUrl: 'x' }]) }
    if (path === '/feed/status') return json({ refreshing: false, lastRefreshAt: s.stamp, neverFetchedChannels: 0, pendingChannels: 0 })
    if (path === '/feed/home') {
      const offset = +url.searchParams.get('offset'), limit = +url.searchParams.get('limit')
      s.calls.push(offset)
      if (offset === s.failOffset) return json({ error: 'x' }, 500)
      const all = [...s.extra, ...Array.from({ length: 200 }, (_, i) => i)].filter(i => !s.removed.has(i)).map(vid)
      return json(all.slice(offset, offset + limit))
    }
    // Enough of a video for the Watch page
    if (path.startsWith('/comments')) return json({ comments: [] })
    if (path === '/stream') return json({ id: 'v80', title: 'Video 80', uploader: 'Chan', uploaderUrl: '', description: '', duration: 120, viewCount: 1, thumbnailUrl: '', service: 'youtube', videoStreams: [], audioStreams: [], subtitles: [], chapters: [], relatedVideos: [] })
    return json([])
  })
  return s
}

/** Lets the app's timers run, then gives the browser a moment */
const tick = async (page, ms = 500) => { await page.clock.runFor(ms); await sleep(200) }
const state = page => page.evaluate(() => {
  const main = document.querySelector('main'), top = main.getBoundingClientRect().top
  const cards = [...main.querySelectorAll('.grid > *')]
  const first = cards.find(c => c.getBoundingClientRect().bottom > top)
  return {
    n: cards.length, scroll: Math.round(main.scrollTop), first: first?.textContent.match(/Video -?\d+/)[0],
    pill: document.body.innerText.includes('New videos'),
  }
})
const scrollDeep = async page => {
  await page.waitForSelector('.grid h3')
  for (let i = 0; i < 2; i++) {
    await page.evaluate(() => { const m = document.querySelector('main'); m.scrollTop = m.scrollHeight })
    await tick(page, 1000)
  }
  await page.evaluate(() => { document.querySelector('main').scrollTop = 25000 })
  await tick(page)
  return state(page)
}
const settled = async page => { for (let i = 0; i < 6; i++) await tick(page, 300); return state(page) }
const same = (a, b) => a.first === b.first && a.n === b.n

const browser = await launch()
try {
  let s = await open(browser), { page } = s
  await page.goto(APP + '/')
  const deep = await scrollDeep(page)
  check('scrolled three pages deep', deep.n === 120, JSON.stringify(deep))

  s.stamp = 2; await tick(page, 61000)
  check('refresh with nothing new changes nothing', same(await state(page), deep) && !(await state(page)).pill)

  await page.reload(); await page.waitForSelector('.grid h3')
  check('reload returns to the same video', same(await settled(page), deep))

  s.subsDelay = 1500
  await page.reload()
  await until(async () => (await page.locator('.grid h3').count()) > 0, 8000)
  check('reload returns there when subscriptions answer after the feed', same(await settled(page), deep))
  s.subsDelay = 0

  await page.getByText('Video 80', { exact: true }).evaluate(el => el.click())
  await tick(page)
  check('opened a video', page.url().includes('/watch'), page.url())
  await page.clock.runFor(6 * 60_000); await sleep(200)
  await page.goBack(); await page.waitForSelector('.grid h3')
  check('back from a video after 6 minutes returns to the same video', same(await settled(page), deep), JSON.stringify(await state(page)))

  s.extra = [-1]; s.stamp = 3; await tick(page, 61000)
  await page.getByRole('button', { name: /New videos/ }).click(); await tick(page)
  check('New videos goes to the top', (await state(page)).scroll === 0)
  await page.reload(); await page.waitForSelector('.grid h3')
  check('a reload after New videos stays at the top', (await settled(page)).scroll === 0)

  await scrollDeep(page)
  s.failOffset = 40; s.calls = []
  await page.reload(); await page.waitForSelector('.grid h3')
  for (let i = 0; i < 12; i++) await tick(page, 1000)
  const failures = s.calls.filter(o => o === 40).length
  check('a failing page stops being requested', failures <= 3, `${failures} requests`)
  s.failOffset = null

  await page.reload(); await scrollDeep(page)
  s.user = 2; s.calls = []
  await page.reload(); await page.waitForSelector('.grid h3')
  const other = await settled(page)
  check("another profile doesn't get the previous one's place", other.scroll === 0 && other.n === 40, JSON.stringify(other))
  check('no page errors', s.errors.length === 0, s.errors.join('\n'))
} finally {
  await browser.close()
}
process.exit(failed() ? 1 : 0)
