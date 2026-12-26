/**
 * Drives Safari in the iPhone simulator through safaridriver (WebDriver, no packages).
 * Usage: node run.mjs <builds-dir> <media-dir> <out-dir>   (builds-dir holds zoom-before, zoom-after, next-before, next-after)
 */
import { execFileSync, spawn } from 'node:child_process'
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { serve, A, B } from './server.mjs'

const [builds, media, out] = process.argv.slice(2)
const device = process.env.SIM_UDID
let driverPort = 4444
let driverUrl = ''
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
  driverUrl = `http://localhost:${++driverPort}`
  const driver = spawn('safaridriver', ['--port', String(driverPort)], { stdio: 'inherit' })
  const stop = () => {
    driver.kill()
    // Safari stays paired with the old session until it is closed
    try { execFileSync('xcrun', ['simctl', 'terminate', device, 'com.apple.mobilesafari'], { stdio: 'ignore' }) } catch {}
  }
  await sleep(3000)
  let value
  for (let attempt = 1; !value; attempt++) {
    try {
      value = await wd('POST', '/session', {
        capabilities: { alwaysMatch: { browserName: 'Safari', platformName: 'iOS', 'safari:useSimulator': true, 'safari:deviceUDID': device } },
      })
    } catch (e) {
      if (attempt === 4) { stop(); throw e }
      await sleep(10_000)
    }
  }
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
    /** WebDriver's own click */
    tap: async css => wd('POST', `${s}/element/${await find(css)}/click`),
    /** A finger going down and up on the element */
    touch: async css => {
      const origin = { 'element-6066-11e4-a52e-4f735466cecf': await find(css) }
      await wd('POST', `${s}/actions`, { actions: [{ type: 'pointer', id: 'finger', parameters: { pointerType: 'touch' }, actions: [
        { type: 'pointerMove', duration: 0, origin, x: 0, y: 0 }, { type: 'pointerDown', button: 0 },
        { type: 'pause', duration: 80 }, { type: 'pointerUp', button: 0 }] }] })
    },
    shot: async name => {
      // The whole simulator screen, so zoom and the keyboard show as on a phone
      const png = join(out, `${name}.png`)
      execFileSync('xcrun', ['simctl', 'io', device, 'screenshot', png], { stdio: 'ignore' })
      // Also small, in the log: artifacts can't be downloaded from everywhere
      const jpg = join(out, `${name}.jpg`)
      execFileSync('sips', ['-Z', '700', '-s', 'format', 'jpeg', '-s', 'formatOptions', '35', png, '--out', jpg], { stdio: 'ignore' })
      console.log(`SHOT ${name} ${readFileSync(jpg).toString('base64')}`)
    },
    end: async () => {
      await wd('DELETE', s).catch(e => console.log('end', e.message))
      stop()
    },
  }
}

/** The field the owner reported (#277): a profile's video limit. Each way of touching it, on a fresh page. */
async function zoom(page, origin, name) {
  const ways = {}
  for (const way of ['tap', 'touch', 'focus']) {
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
      if (way === 'focus') await page.js(`document.querySelector('[data-sim]').focus()`)
      else await page[way]('[data-sim]')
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
