/** The app's play button tells the truth: Pause only while the song's time moves (#281) */
import type { Page } from '@playwright/test'
import { test, expect } from '../lib/fixtures'
import { makeSongList, openPlayer } from '../lib/app'
import { expectPlaying, media } from '../lib/media'

/** Longer than this with the wrong button is what a person sees. The app itself waits 2.5 s before it starts a song again. */
const TOO_LONG_MS = 1500

type Lies = { pauseWhileStill: number; playWhileMoving: number; longestGap: number }

/** From now on, compares the button on screen (mini player or full player) with whether the time moves */
const watchButton = (page: Page) => page.evaluate(() => {
  const w = window as unknown as { __playing: () => HTMLMediaElement | undefined; __lies: Lies & { stop: () => void } }
  let time = -1
  let last = performance.now()
  let still = 0
  let moving = 0
  let wasStill = false
  let wasMoving = false
  const timer = setInterval(() => {
    const now = performance.now()
    const passed = now - last
    last = now
    w.__lies.longestGap = Math.max(w.__lies.longestGap, Math.round(passed))
    const at = w.__playing()?.currentTime ?? -1
    const moves = at >= 0 && at !== time
    time = at
    const player = document.querySelector('[data-testid="now-playing"]') ?? document.querySelector('[data-testid="mini-player"]')
    const button = [...player?.querySelectorAll('button') ?? []].find(b => /^(Play|Pause)$/.test(b.getAttribute('aria-label') ?? ''))
    // The circle says "loading", which is true either way
    const says = !button || button.querySelector('.animate-spin') ? 'loading' : button.getAttribute('aria-label')
    // Only the time between two samples that both show the wrong button counts. A busy test machine can stop for
    // seconds, and what the button showed meanwhile is unknown: one sample after that must not count it all.
    const isStill = says === 'Pause' && !moves
    const isMoving = says === 'Play' && moves
    still = isStill && wasStill ? still + passed : 0
    moving = isMoving && wasMoving ? moving + passed : 0
    wasStill = isStill
    wasMoving = isMoving
    w.__lies.pauseWhileStill = Math.max(w.__lies.pauseWhileStill, Math.round(still))
    w.__lies.playWhileMoving = Math.max(w.__lies.playWhileMoving, Math.round(moving))
  }, 100)
  w.__lies = { pauseWhileStill: 0, playWhileMoving: 0, longestGap: 0, stop: () => clearInterval(timer) }
})

async function expectHonestButton(page: Page) {
  const lies = await page.evaluate(() => {
    const { stop, ...found } = (window as unknown as { __lies: Lies & { stop: () => void } }).__lies
    stop()
    return found
  })
  // A freeze the app causes itself leaves no two samples to compare: keep it in sight
  if (lies.longestGap > TOO_LONG_MS) test.info().annotations.push({ type: 'note', description: `the page stood still for ${lies.longestGap} ms` })
  expect(lies.pauseWhileStill, 'ms of Pause shown while the song stood still').toBeLessThan(TOO_LONG_MS)
  expect(lies.playWhileMoving, 'ms of Play shown while the song played').toBeLessThan(TOO_LONG_MS)
}

const tapPlay = (page: Page) => page.getByRole('main').getByRole('button', { name: 'Play', exact: true }).click()

test('the play button matches the song, in the small and the full player', async ({ page }) => {
  await page.goto(`/music/playlist/${await makeSongList(page, 2)}`)
  await watchButton(page)
  await tapPlay(page)
  await expectPlaying(page)
  await expect(page.getByTestId('mini-player').getByRole('button', { name: 'Pause', exact: true })).toBeVisible()
  await expectHonestButton(page)

  await watchButton(page)
  const player = await openPlayer(page)
  await player.getByRole('button', { name: 'Next song' }).click()
  await expectPlaying(page)
  await player.getByRole('button', { name: 'Pause', exact: true }).click()
  await expect.poll(() => media(page), { message: 'did not pause' }).toBeNull()
  await expect(player.getByRole('button', { name: 'Play', exact: true })).toBeVisible()
  await player.getByRole('button', { name: 'Play', exact: true }).click()
  await expectPlaying(page)
  await expectHonestButton(page)
})

test('the full player opens at once while a song loads (#282)', async ({ page }) => {
  await page.goto(`/music/playlist/${await makeSongList(page, 2)}`)
  await tapPlay(page)
  // The circle: the song has no sound yet
  await expect(page.getByTestId('mini-player').locator('.animate-spin')).toBeVisible()
  const ms = await page.evaluate(() => new Promise<number>(done => {
    const from = performance.now()
    document.querySelector<HTMLElement>('[data-testid="mini-player"] button[aria-label^="Now playing: "]')!.click()
    const look = () => (document.querySelector('[data-testid="now-playing"]')
      ? setTimeout(() => done(performance.now() - from)) : requestAnimationFrame(look))
    requestAnimationFrame(look)
  }))
  expect(ms, 'ms from the tap to the player').toBeLessThan(1000)
  await expectPlaying(page)
})

/**
 * What an iPhone's log showed: the browser says the song plays, and the time stays at 0:00 until someone pauses and
 * plays. Chromium doesn't do that by itself, so its first start of the song is replaced by one that behaves so.
 */
const startsInNameOnly = (page: Page) => page.addInitScript(() => {
  const play = HTMLMediaElement.prototype.play
  let done = false
  HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
    // The silent clip that unlocks sound is a data: address
    if (done || this instanceof HTMLVideoElement || this.src.startsWith('data:')) return play.call(this)
    done = true
    const own = this as unknown as Record<string, unknown>
    const tell = (name: string) => this.dispatchEvent(new Event(name))
    const free = () => { delete own.paused; delete own.pause; delete own.play }
    Object.defineProperty(this, 'paused', { configurable: true, get: () => false })
    own.pause = () => { free(); tell('pause') }
    own.play = () => { free(); return play.call(this) }
    setTimeout(() => tell('play'))
    this.addEventListener('canplay', () => { if (Object.prototype.hasOwnProperty.call(this, 'paused')) tell('playing') }, { once: true })
    return Promise.resolve()
  }
})

for (const where of ['small', 'full'] as const) {
  test(`a song that starts in name only is started by the app, in the ${where} player (#281)`, async ({ page }) => {
    await startsInNameOnly(page)
    await page.goto(`/music/playlist/${await makeSongList(page, 2)}`)
    await watchButton(page)
    await tapPlay(page)
    if (where === 'full') await openPlayer(page)
    // No second tap
    await expectPlaying(page)
    await expectHonestButton(page)
  })
}
