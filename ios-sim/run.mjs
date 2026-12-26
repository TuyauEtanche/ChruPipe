/**
 * Drives Safari in the iPhone simulator through safaridriver (WebDriver, no packages).
 * Usage: node run.mjs <builds-dir> <media-dir> <out-dir>   (builds-dir holds zoom-before, zoom-after, next-before, next-after)
 */
import { execFileSync, spawn } from 'node:child_process'
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { serve, A, B } from './server.mjs'

const [builds, media, out] = process.argv.slice(2)
const device = process.env.SIM_UDID
const driverUrl = 'http://localhost:4444'
const sleep = ms => new Promise(done => setTimeout(done, ms))
mkdirSync(out, { recursive: true })

async function wd(method, path, body) {
  const res = await fetch(driverUrl + path, {
    method, headers: { 'content-type': 'application/json' },
    body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
    signal: AbortSignal.timeout(240_000),
  })
  const { value } = await res.json()
  if (!res.ok) throw new Error(`${method} ${path}: ${value?.error} ${value?.message}`)
  return value
}

async function session() {
  const value = await wd('POST', '/session', {
    capabilities: { alwaysMatch: { browserName: 'Safari', platformName: 'iOS', 'safari:useSimulator': true, 'safari:deviceUDID': device } },
  })
  const s = `/session/${value.sessionId}`
  const js = (script, ...args) => wd('POST', `${s}/execute/sync`, { script, args })
  const until = async (what, script, ms = 30_000) => {
    const end = Date.now() + ms
    for (;;) {
      const found = await js(script)
      if (found) return found
      if (Date.now() > end) throw new Error(`timed out: ${what}`)
      await sleep(500)
    }
  }
  return {
    version: value.capabilities.browserVersion, js, until,
    go: url => wd('POST', `${s}/url`, { url }),
    /** A tap, as far as safaridriver can make one */
    tap: async (using, value) => {
      const element = await wd('POST', `${s}/element`, { using, value })
      await wd('POST', `${s}/element/${Object.values(element)[0]}/click`)
    },
    shot: async name => {
      // The whole simulator screen, so zoom and the keyboard show as on a phone
      if (device) execFileSync('xcrun', ['simctl', 'io', device, 'screenshot', join(out, `${name}.png`)], { stdio: 'ignore' })
    },
    end: () => wd('DELETE', s).catch(() => {}),
  }
}

async function zoom(page, origin, name) {
  for (const path of ['/music/search?q=&type=songs', '/settings', '/library']) {
    await page.go(origin + path)
    await sleep(3000)
    // Marks the first text field on screen
    const size = await page.js(`
      const field = [...document.querySelectorAll('input, textarea')].find(e =>
        !['hidden','file','checkbox','radio','range','button','submit'].includes(e.type) && !e.disabled && e.getClientRects().length)
      if (!field) return null
      field.id ||= 'sim-field'; field.setAttribute('data-sim', ''); field.scrollIntoView({ block: 'center' })
      return parseFloat(getComputedStyle(field).fontSize)`)
    if (size === null) continue
    const before = await page.js('return visualViewport.scale')
    await page.tap('css selector', '[data-sim]')
    await sleep(2500)
    const after = await page.js('return { scale: visualViewport.scale, focused: document.activeElement?.hasAttribute("data-sim") }')
    await page.shot(name)
    return { path, fontSize: size, scaleBefore: before, scaleAfter: after.scale, focused: after.focused, zoomed: after.scale > before + 0.01 }
  }
  throw new Error('no text field found')
}

const state = `const v = document.querySelector('video')
  return { page: location.pathname, video: v ? { paused: v.paused, t: +v.currentTime.toFixed(1), ready: v.readyState,
    error: v.error?.code ?? null, same: v === window.simVideo } : null }`

async function nextVideo(page, origin, name) {
  const steps = {}
  await page.go(`${origin}/watch/${A}`)
  await page.until('video', `const v = document.querySelector('video'); return v && v.readyState >= 1`)
  await sleep(2000)
  steps.openedWithoutTap = await page.js(state)
  await page.js(`window.simVideo = document.querySelector('video')`)
  if (steps.openedWithoutTap.video.paused) {
    // The first Play button on screen
    await page.js(`[...document.querySelectorAll('button')]
      .find(b => /^Play/.test(b.ariaLabel || b.title) && b.getClientRects().length)?.setAttribute('data-sim-play', '')`)
    await page.tap('css selector', '[data-sim-play]')
  }
  await page.until('first video playing', `const v = document.querySelector('video'); return !v.paused && v.currentTime > 1`)
  await page.js(`const v = document.querySelector('video'); v.currentTime = v.duration - 1.5`)
  await page.until('next video page', `return location.pathname.includes('${B}')`)
  await page.until('next video loaded', `const v = document.querySelector('video'); return v && v.readyState >= 2`)
  await sleep(5000)
  steps.next = await page.js(state)
  await page.shot(name)
  const v = steps.next.video
  return { ...steps, playing: !v.paused && v.t > 1 }
}

const driver = spawn('safaridriver', ['--port', '4444'], { stdio: 'inherit' })
await sleep(3000)
const results = []
let port = 8100
for (const [check, run] of [['zoom', zoom], ['next', nextVideo]]) {
  for (const when of ['before', 'after']) {
    const server = await serve(join(builds, `${check}-${when}`), media, ++port)
    for (const attempt of [1, 2]) {
      const name = `${check}-${when}-${attempt}`
      let page
      const result = { name }
      try {
        page = await session()
        result.safari = page.version
        Object.assign(result, await run(page, `http://localhost:${port}`, name))
      } catch (e) {
        result.error = e.message
        if (page) {
          result.last = await page.js(state).catch(() => null)
          await page.shot(name).catch(() => {})
        }
      } finally {
        await page?.end()
      }
      results.push(result)
      console.log(`::notice title=${name}::${JSON.stringify(result)}`)
    }
    server.closeAllConnections()
    server.close()
  }
}
driver.kill()
writeFileSync(join(out, 'results.json'), JSON.stringify(results, null, 2))
if (process.env.GITHUB_STEP_SUMMARY) {
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, '```json\n' + JSON.stringify(results, null, 2) + '\n```\n')
}
// A trial: what the checks find is the result, not a failure. Only a run that measured nothing fails.
process.exit(results.every(r => r.error) ? 1 : 0)
