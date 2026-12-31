// Shared helpers for the browser smoke tests (see README.md)
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? 'playwright-core')
export const EDGE = process.env.EDGE ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
export const APP = process.env.APP ?? 'http://localhost:5199'
export const CTL = 'http://localhost:8080'

export async function ctl(set) { return (await fetch(`${CTL}/__ctl?set=${encodeURIComponent(JSON.stringify(set))}`)).json() }
export const serverLog = async () => (await fetch(`${CTL}/__log`)).json()
export const clearLog = () => fetch(`${CTL}/__clear`)

export async function open(browser, url = '/music') {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const page = await ctx.newPage()
  // The engine keeps its <audio> out of the page: capture it
  await page.addInitScript(() => {
    const Real = window.Audio
    window.Audio = function (...args) { const a = new Real(...args); window.__audio = a; return a }
    window.Audio.prototype = Real.prototype
  })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.goto(APP + url, { waitUntil: 'networkidle' })
  return { ctx, page, errors }
}

/** Helpers evaluated inside the page against the app's own modules */
export const engine = page => ({
  call: (fn, ...args) => page.evaluate(async ([fn, args]) => {
    const m = await import('/src/player/player.ts')
    return m[fn](...args)
  }, [fn, args]),
  state: () => page.evaluate(async () => {
    const { useMusicStore } = await import('/src/player/useMusicStore.ts')
    const s = useMusicStore.getState()
    const a = window.__audio
    return { index: s.index, playing: s.playing, loading: s.loading, error: s.error, sleep: s.sleep, rate: s.rate, streamRanges: s.streamRanges,
      t: a?.currentTime ?? null, paused: a?.paused ?? null, pr: a?.playbackRate ?? null, src: a?.src?.slice(0, 40) ?? null, ready: a?.readyState ?? null }
  }),
  play: (tracks, start = 0) => page.evaluate(async ([tracks, start]) => {
    const m = await import('/src/player/player.ts')
    m.playTracks(tracks, start)
  }, [tracks, start]),
})

export const ep = (id, kind = 'podcast', duration = 300) => ({ id, title: id, artist: 'Show', duration, thumbnailUrl: '', kind })
export const sleep = ms => new Promise(r => setTimeout(r, ms))
export async function until(fn, ms = 15000, step = 100) {
  const end = Date.now() + ms
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return null; await sleep(step) }
}

let failures = 0
export function check(name, ok, detail = '') {
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`)
}
export const failed = () => failures
export const launch = () => chromium.launch({ executablePath: EDGE, args: ['--autoplay-policy=no-user-gesture-required'] })
