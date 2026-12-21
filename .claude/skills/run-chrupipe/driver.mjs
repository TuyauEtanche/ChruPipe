// Screenshot driver for the ChruPipe frontend (no backend needed: the API is mocked with page.route).
// Usage (from the repo root, Vite already on :5199):
//   node .claude/skills/run-chrupipe/driver.mjs <outDir> [route ...]      e.g. / /search?q=cats /music
// Env: APP (default http://localhost:5199), CHROME (default /opt/pw-browsers/chromium),
//      PLAYWRIGHT_CORE (default /opt/node-tools/node_modules/playwright-core), PHONE=1 for 390x844.
import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? '/opt/node-tools/node_modules/playwright-core')
const APP = process.env.APP ?? 'http://localhost:5199'
const [out = 'shots', ...routes] = process.argv.slice(2)
fs.mkdirSync(out, { recursive: true })

const vid = (id, h) => ({ id, title: `Video ${id}`, uploader: 'Chan', uploaderUrl: 'https://www.youtube.com/channel/UC1', duration: 120, viewCount: 10,
  uploadDate: '', uploadDateTimestamp: Date.now() - h * 3_600_000, thumbnailUrl: '', url: `https://www.youtube.com/watch?v=${id}`, service: 'youtube' })
const VIDS = [vid('a1', 2), vid('a2', 30), vid('a3', 100), vid('a4', 400)]
const ME = { id: 1, username: 'tester', isAdmin: true, createdAt: '', canDownload: true, downloadQuotaMb: null, passwordChangeRequired: false }
const answers = {
  '/auth/status': { needsSetup: false, user: ME },
  '/subscriptions': [{ id: 1, channelId: 'UC1', channelName: 'Chan', channelUrl: 'https://www.youtube.com/channel/UC1', avatarUrl: '' }],
  '/feed/home': VIDS,
  '/feed/status': { refreshing: false, lastRefreshAt: 1, neverFetchedChannels: 0, pendingChannels: 0 },
  '/services': [{ id: 'youtube', name: 'YouTube', supportsTrending: true }],
  '/search': { query: 'x', service: 'youtube', items: VIDS },
}

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/opt/pw-browsers/chromium', args: ['--no-sandbox'] })
const phone = !!process.env.PHONE
const ctx = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 800 }, hasTouch: phone, isMobile: phone })
const page = await ctx.newPage()
const errors = []
page.on('pageerror', e => errors.push(e.message))
await page.route('**/api/**', route => {
  const p = new URL(route.request().url()).pathname
  if (!p.startsWith('/api/')) return route.continue() // Vite serves src/api/*.ts modules under /src/api/
  const key = p.replace(/^\/api/, '')
  const body = answers[key] ?? (key.startsWith('/trending') || key.startsWith('/popular') ? VIDS : [])
  route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
})
for (const r of routes.length ? routes : ['/']) {
  await page.goto(APP + r, { waitUntil: 'networkidle' })
  const file = path.join(out, (r.replace(/[^\w]+/g, '_').replace(/^_|_$/g, '') || 'home') + (phone ? '.phone' : '') + '.png')
  await page.screenshot({ path: file })
  console.log(`${file}  title=${JSON.stringify(await page.title())}  cards=${await page.locator('.card').count()}`)
}
console.log(errors.length ? `PAGE ERRORS:\n${errors.join('\n')}` : 'no page errors')
await browser.close()
