// M3 browser smoke: search suggestions, Home Last 24 hours / Last 7 days chips, skeleton loading.
// API is mocked with page.route, so only `pnpm vite --port 5199` is needed (see README.md).
import { launch, APP, check, failed, sleep, until } from './harness.mjs'

const NOW = Date.now()
const H = 3_600_000
const vid = (id, hoursAgo) => ({
  id, title: `Video ${id}`, uploader: 'Chan', uploaderUrl: 'https://www.youtube.com/channel/UC1', duration: 120, viewCount: 10,
  uploadDate: '', uploadDateTimestamp: hoursAgo == null ? null : NOW - hoursAgo * H, thumbnailUrl: '', url: `https://www.youtube.com/watch?v=${id}`, service: 'youtube',
})
const HOME = [vid('a1', 2), vid('a2', 30), vid('a3', 100), vid('a4', 400), vid('a5', null)]

async function mock(page, o = {}) {
  const log = { suggest: [], search: [] }
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url())
    if (!url.pathname.startsWith('/api/')) return route.continue() // Vite's own src/api/*.ts modules
    const path = url.pathname.replace(/^\/api/, '')
    const json = (body, status = 200, delay = 0) => sleep(delay).then(() => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }))
    if (path === '/auth/status') return json({ needsSetup: false, user: { id: 1, username: 'tester', isAdmin: true, createdAt: '', canDownload: true, downloadQuotaMb: null, passwordChangeRequired: false } })
    if (path === '/search/suggestions') {
      const q = url.searchParams.get('q'); log.suggest.push(q)
      if (o.suggestFail) return json({ error: 'x' }, 502)
      // longer queries answer faster, so an old slow answer can arrive last
      return json([`${q} one`, `${q} two`], 200, q.length <= 2 ? 700 : 50)
    }
    if (path === '/search') { log.search.push(url.searchParams.get('q')); return json({ query: 'x', service: 'youtube', items: o.searchItems ?? [vid('s1', 5)] }, 200, o.searchDelay ?? 0) }
    if (path === '/subscriptions') return json([{ id: 1, channelId: 'UC1', channelName: 'Chan', channelUrl: 'https://www.youtube.com/channel/UC1', avatarUrl: '' }])
    if (path === '/feed/home') return json(o.home ?? HOME, 200, o.homeDelay ?? 0)
    if (path === '/feed/status') return json({ refreshing: false, lastRefreshAt: 1, neverFetchedChannels: 0, pendingChannels: 0 })
    if (path === '/services') return json([{ id: 'youtube', name: 'YouTube', supportsTrending: true }])
    if (path.startsWith('/trending') || path.startsWith('/popular')) return json(o.trending ?? [vid('t1', 1)], 200, o.trendDelay ?? 0)
    return json([])
  })
  return log
}
const overflow = page => page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1)

const browser = await launch()
for (const [label, vp, touch] of [['desktop 1280x800', { width: 1280, height: 800 }, false], ['phone 390x844', { width: 390, height: 844 }, true]]) {
  console.log(`\n== ${label}`)
  const ctx = await browser.newContext({ viewport: vp, hasTouch: touch, isMobile: touch })
  const page = await ctx.newPage()
  const errors = []; page.on('pageerror', e => errors.push(e.message))
  const log = await mock(page)
  await page.goto(APP + '/', { waitUntil: 'networkidle' })

  // ---- Home chips
  const cards = () => page.locator('.card h3').count()
  check('Home loads all 5 videos under All', await until(async () => (await cards()) === 5, 5000))
  check('chip All is marked selected', (await page.getByRole('button', { name: 'All', exact: true }).getAttribute('aria-pressed')) === 'true')
  const before = log.search.length
  await page.getByRole('button', { name: 'Last 24 hours', exact: true }).click()
  check('Last 24 hours shows only the video from 2 hours ago', (await cards()) === 1 && (await page.locator('.card h3').first().innerText()) === 'Video a1')
  check('Last 24 hours marked selected, All not', (await page.getByRole('button', { name: 'Last 24 hours', exact: true }).getAttribute('aria-pressed')) === 'true' && (await page.getByRole('button', { name: 'All', exact: true }).getAttribute('aria-pressed')) === 'false')
  await page.getByRole('button', { name: 'Last 7 days', exact: true }).click()
  check('Last 7 days shows 3 (2h, 30h, 100h); 400h and no-timestamp are left out', (await cards()) === 3)
  await page.getByRole('button', { name: 'All', exact: true }).click()
  check('All restores everything incl. the video without a timestamp', (await cards()) === 5)
  check('chips made no network requests of their own', log.search.length === before)
  check('no horizontal overflow on Home', !(await overflow(page)))

  // ---- Suggestions
  const input = page.getByRole('combobox', { name: 'Search' })
  await input.click()
  await input.pressSequentially('lofi', { delay: 30 })
  await page.locator('#video-search-list').getByRole('option', { name: 'lofi one' }).waitFor({ timeout: 4000 })
  check('suggestions appear after typing', (await page.locator('#video-search-list').getByRole('option').count()) === 2, JSON.stringify(await page.locator('#video-search-list').getByRole('option').allInnerTexts()))
  check('typing quickly sent one debounced request (the last text)', log.suggest.at(-1) === 'lofi' && log.suggest.filter(q => q === 'lo' || q === 'lof').length === 0, JSON.stringify(log.suggest))
  check('dropdown stays inside the viewport width', await page.evaluate(() => { const r = document.querySelector('#video-search-list').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth }))
  // keyboard
  await input.press('ArrowDown'); await input.press('ArrowDown')
  check('ArrowDown highlights the 2nd suggestion', (await page.locator('#video-search-list').getByRole('option', { name: 'lofi two' }).getAttribute('aria-selected')) === 'true')
  await input.press('ArrowUp')
  check('ArrowUp moves back', (await page.locator('#video-search-list').getByRole('option', { name: 'lofi one' }).getAttribute('aria-selected')) === 'true')
  await input.press('Escape')
  check('Escape closes the list', (await page.locator('#video-search-list').count()) === 0)
  await input.press('ArrowDown') // reopens the list
  await page.locator('#video-search-list').getByRole('option', { name: 'lofi one' }).waitFor({ timeout: 4000 })
  await input.press('ArrowDown')
  await input.press('ArrowDown')
  await input.press('Enter')
  await page.waitForURL(/\/search\?q=lofi%20two/, { timeout: 4000 }).catch(() => {})
  check('Enter on a highlighted suggestion searches for it', page.url().includes('q=lofi%20two'), page.url())
  check('selected suggestion becomes a recent search', await page.evaluate(() => (localStorage.getItem('chrupipe-store') ?? JSON.stringify(Object.entries(localStorage))).includes('lofi two')))
  // mouse / touch click
  await input.click(); await input.fill(''); await input.pressSequentially('jazz', { delay: 20 })
  await page.locator('#video-search-list').getByRole('option', { name: 'jazz two' }).waitFor({ timeout: 4000 })
  await (touch ? page.locator('#video-search-list').getByRole('option', { name: 'jazz two' }).tap() : page.locator('#video-search-list').getByRole('option', { name: 'jazz two' }).click())
  await page.waitForURL(/q=jazz%20two/, { timeout: 4000 }).catch(() => {})
  check(`${touch ? 'tap' : 'click'} on a suggestion searches for it`, page.url().includes('q=jazz%20two'), page.url())
  // plain Enter still searches the typed text
  await input.fill('plain text'); await input.press('Enter')
  await page.waitForURL(/q=plain%20text/, { timeout: 4000 }).catch(() => {})
  check('plain Enter searches the typed text', page.url().includes('q=plain%20text'))
  // stale answers: "ab" is slow (700ms), then "abcd" is fast; the old answer must not win
  await input.fill(''); await input.pressSequentially('ab'); await sleep(260)
  await input.pressSequentially('cd'); await sleep(1200)
  const texts = await page.locator('#video-search-list').getByRole('option').allInnerTexts()
  check('older slow answer did not overwrite the newer one', texts.some(t => t.includes('abcd')) && !texts.some(t => t.startsWith('ab one')), JSON.stringify(texts))
  // one letter: no request
  const n = log.suggest.length
  await input.fill('x'); await sleep(500)
  check('one character makes no suggestion request', log.suggest.length === n)
  check('no horizontal overflow with the dropdown open', !(await overflow(page)))
  check(`no page errors (${label})`, errors.length === 0, errors.join(' | '))
  await ctx.close()
}

// ---- Suggestions backend failure: search still works
{
  console.log('\n== suggestions failing')
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const page = await ctx.newPage()
  await mock(page, { suggestFail: true })
  await page.goto(APP + '/', { waitUntil: 'networkidle' })
  const input = page.getByRole('combobox', { name: 'Search' })
  await input.click(); await input.pressSequentially('lofi', { delay: 20 })
  check('failure shows a quiet notice', await until(async () => (await page.getByText('Suggestions unavailable').count()) > 0, 4000))
  await input.press('Enter')
  await page.waitForURL(/q=lofi/, { timeout: 4000 }).catch(() => {})
  check('normal search still works', page.url().includes('q=lofi') && (await until(async () => (await page.locator('.card h3').count()) === 1, 4000)))
  await ctx.close()
}

// ---- Skeletons
for (const [label, vp] of [['desktop', { width: 1280, height: 800 }], ['phone', { width: 390, height: 844 }]]) {
  console.log(`\n== skeletons ${label}`)
  for (const [name, path, opt] of [['Home', '/', { homeDelay: 1500 }], ['Search', '/search?q=lofi&service=youtube', { searchDelay: 1500 }], ['Popular', '/popular', { trendDelay: 1500 }]]) {
    const ctx = await browser.newContext({ viewport: vp, reducedMotion: 'no-preference' })
    const page = await ctx.newPage()
    await mock(page, opt)
    await page.goto(APP + path, { waitUntil: 'domcontentloaded' })
    const sk = page.locator('[aria-busy="true"]')
    await sk.waitFor({ timeout: 4000 })
    const skInfo = await page.evaluate(() => {
      const g = document.querySelector('[aria-busy="true"]'); const c = g.children[0].getBoundingClientRect()
      const cols = getComputedStyle(g).gridTemplateColumns.split(' ').length
      return { cols, w: Math.round(c.width), h: Math.round(c.height), animated: getComputedStyle(g.children[0]).animationName !== 'none', n: g.children.length }
    })
    check(`${name} shows skeleton`, skInfo.n === 12, JSON.stringify(skInfo))
    check(`${name} skeleton: no horizontal overflow`, !(await overflow(page)))
    await page.waitForSelector('.card h3', { timeout: 6000 })
    const loaded = await page.evaluate(() => { const c = document.querySelector('.card').getBoundingClientRect(); return { w: Math.round(c.width), h: Math.round(c.height), cols: getComputedStyle(document.querySelector('.card').parentElement).gridTemplateColumns.split(' ').length } })
    check(`${name} skeleton column count and card width match loaded cards`, loaded.cols === skInfo.cols && Math.abs(loaded.w - skInfo.w) <= 2, `skeleton ${JSON.stringify(skInfo)} loaded ${JSON.stringify(loaded)}`)
    check(`${name} skeleton gone after load`, (await page.locator('[aria-busy="true"]').count()) === 0)
    await ctx.close()
  }
}
{ // reduced motion
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' })
  const page = await ctx.newPage()
  await mock(page, { homeDelay: 1500 })
  await page.goto(APP + '/', { waitUntil: 'domcontentloaded' })
  await page.locator('[aria-busy="true"]').waitFor({ timeout: 4000 })
  const anim = await page.evaluate(() => getComputedStyle(document.querySelector('[aria-busy="true"]').children[0]).animationName)
  check('reduced motion: skeleton does not animate', anim === 'none', anim)
  await ctx.close()
}
{ // empty + error states
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const page = await ctx.newPage()
  await mock(page, { searchItems: [] })
  await page.goto(APP + '/search?q=zzz', { waitUntil: 'networkidle' })
  check('Search empty state still shows', (await page.getByText('No results found').count()) === 1)
  await ctx.close()
  const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const p2 = await ctx2.newPage()
  await mock(p2, {})
  await p2.route(/\/api\/trending/, r => r.fulfill({ status: 500, body: 'x' }))
  await p2.goto(APP + '/popular', { waitUntil: 'networkidle' })
  check('Popular error state still shows', await until(async () => (await p2.getByText('Could not load trending content.').count()) === 1, 15000))
  await ctx2.close()
}
await browser.close()
console.log(failed() ? `\n${failed()} FAILED` : '\nall passed')
process.exit(failed() ? 1 : 0)
