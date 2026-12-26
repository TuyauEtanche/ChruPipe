/**
 * Drives Safari in the iPhone simulator through Appium (WebDriver; a tap is a real touch on the simulator's screen).
 * Expects an Appium server on :4723.
 * Usage: node run.mjs <builds-dir> <media-dir> <out-dir>   (builds-dir holds zoom-before, zoom-after, next-before, next-after)
 */
import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { serve, A, B } from './server.mjs'

const [builds, media, out] = process.argv.slice(2)
const device = process.env.SIM_UDID
const driverUrl = 'http://localhost:4723'
const sleep = ms => new Promise(done => setTimeout(done, ms))
mkdirSync(out, { recursive: true })

async function wd(method, path, body) {
  const res = await fetch(driverUrl + path, {
    method, headers: { 'content-type': 'application/json' },
    body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
    signal: AbortSignal.timeout(900_000),
  })
  const { value } = await res.json()
  if (!res.ok) throw new Error(`${method} ${path}: ${value?.error} ${value?.message}`)
  return value
}

async function session() {
  const value = await wd('POST', '/session', {
    capabilities: { alwaysMatch: {
      platformName: 'iOS', browserName: 'Safari', 'appium:automationName': 'XCUITest', 'appium:udid': device,
      'appium:nativeWebTap': true, 'appium:noReset': true, 'appium:newCommandTimeout': 600,
      'appium:wdaLaunchTimeout': 600_000, 'appium:wdaConnectionTimeout': 600_000,
    } },
  })
  const s = `/session/${value.sessionId}`
  const js = (script, ...args) => wd('POST', `${s}/execute/sync`, { script, args })
  const until = async (what, script, ms = 20_000) => {
    const end = Date.now() + ms
    for (;;) {
      const found = await js(script)
      if (found) return found
      if (Date.now() > end) throw new Error(`timed out: ${what}`)
      await sleep(500)
    }
  }
  const find = async css => Object.values(await wd('POST', `${s}/element`, { using: 'css selector', value: css }))[0]
  return {
    version: value.capabilities.browserVersion, js, until,
    go: url => wd('POST', `${s}/url`, { url }),
    tap: async css => wd('POST', `${s}/element/${await find(css)}/click`),
    shot: async name => {
      // The whole simulator screen, so zoom and the keyboard show as on a phone
      const png = join(out, `${name}.png`)
      execFileSync('xcrun', ['simctl', 'io', device, 'screenshot', png], { stdio: 'ignore' })
      // Also small, in the log: artifacts can't be downloaded from everywhere
      const jpg = join(out, `${name}.jpg`)
      execFileSync('sips', ['-Z', '700', '-s', 'format', 'jpeg', '-s', 'formatOptions', '35', png, '--out', jpg], { stdio: 'ignore' })
      console.log(`SHOT ${name} ${readFileSync(jpg).toString('base64')}`)
    },
    end: () => wd('DELETE', s).catch(e => console.log('end', e.message)),
  }
}

/** The field the owner reported (#277): a profile's video limit. */
async function zoom(page, origin, name) {
  const ways = {}
  for (const way of ['tap']) {
    await page.go(`${origin}/admin/profiles`)
    await page.until('profile card', `const b = document.querySelector('li > button'); b?.setAttribute('data-sim-card', ''); return !!b`)
    await page.js(listen)
    const card = await page.js(middle('[data-sim-card]'))
    await page.tap('[data-sim-card]')
    await sleep(2000)
    console.log(`::notice title=${name} card ${way}::${JSON.stringify({ card, events: await page.js(events) })}`)
    await page.until('limit field', `const f = document.querySelector('input[inputmode=decimal]'); f?.setAttribute('data-sim', ''); return !!f`)
    await sleep(1500) // the sheet slides in
    const look = `const f = document.querySelector('[data-sim]'); return { fontSize: parseFloat(getComputedStyle(f).fontSize),
      scale: +visualViewport.scale.toFixed(3), focused: document.activeElement === f }`
    const before = await page.js(look)
    try {
      await page.tap('[data-sim]')
      await sleep(2500)
      const after = await page.js(look)
      console.log(`::notice title=${name} field ${way}::${JSON.stringify(await page.js(events))}`)
      ways[way] = { fontSize: after.fontSize, scaleBefore: before.scale, scaleAfter: after.scale, focused: after.focused }
    } catch (e) {
      ways[way] = { error: e.message }
    }
    await page.shot(`${name}-${way}`)
  }
  return { ways, zoomed: Object.values(ways).some(w => w.scaleAfter > w.scaleBefore + 0.01) }
}

/** Notes every touch, click and focus the page gets, and where */
const listen = `window.simEvents = []
  for (const type of ['pointerdown', 'touchstart', 'touchend', 'click', 'focusin', 'play', 'pause', 'seeked']) {
    addEventListener(type, e => {
      const t = e.target, at = e.changedTouches?.[0] ?? e
      simEvents.push([type, t.tagName, (t.ariaLabel || t.title || t.textContent || '').trim().slice(0, 30),
        Math.round(at.clientX ?? -1), Math.round(at.clientY ?? -1), e.isTrusted ? '' : 'script'].join(' '))
    }, true)
  }`
/** The middle of an element, to compare with where the tap landed */
const middle = css => `const r = document.querySelector('${css}').getBoundingClientRect()
  return [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2), innerWidth, innerHeight]`
const events = 'return (window.simEvents ?? []).slice(0, 14)'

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
    await page.js(listen)
    steps.playAt = await page.js(middle('[data-sim-play]'))
    await page.tap('[data-sim-play]')
    await sleep(3000)
    console.log(`::notice title=${name} play::${JSON.stringify({ at: steps.playAt, events: await page.js(events), ...await page.js(state) })}`)
    await page.shot(`${name}-played`)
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

const results = []
let port = 8100
for (const [check, run] of [['zoom', zoom], ['next', nextVideo]]) {
  for (const when of ['before', 'after']) {
    const server = await serve(join(builds, `${check}-${when}`), media, ++port)
    for (const attempt of [1]) {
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
writeFileSync(join(out, 'results.json'), JSON.stringify(results, null, 2))
if (process.env.GITHUB_STEP_SUMMARY) {
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, '```json\n' + JSON.stringify(results, null, 2) + '\n```\n')
}
// A trial: what the checks find is the result, not a failure. Only a run that measured nothing fails.
process.exit(results.every(r => r.error) ? 1 : 0)
