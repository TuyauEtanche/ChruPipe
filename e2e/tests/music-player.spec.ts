/** Playing a list: the queue, the next song, Repeat, and the lock screen's buttons (#258) */
import type { Page } from '@playwright/test'
import { content } from '../content'
import { test, expect } from '../lib/fixtures'
import { audioOnlyButton, jumpTo, openPlayer, pageTitle, playSongList, side, songPlaying, toTheEnd } from '../lib/app'
import { expectPlaying, expectSound, media } from '../lib/media'

const tag = { tag: '@full' }
const titles = content.songs.map(s => s.title)

test('the queue plays in the order it shows, after adding and removing', tag, async ({ page }) => {
  await playSongList(page, 3)
  // A fourth time round: the first song again, at the end of the queue
  await page.getByRole('button', { name: `More for ${titles[0]}` }).first().click()
  await page.getByRole('menuitem', { name: 'Add to queue' }).click()
  const player = await openPlayer(page)
  await player.getByRole('button', { name: /^Show the queue/ }).click()
  const queue = page.getByRole('dialog', { name: 'Queue' })
  await queue.getByRole('button', { name: `Remove ${titles[1]} from the queue` }).click()
  const shown = await queue.getByRole('button', { name: /^More for / })
    .evaluateAll(buttons => buttons.map(b => b.getAttribute('aria-label')!.replace(/^More for /, '')))
  expect(shown.slice(0, 3)).toEqual([titles[0], titles[2], titles[0]])
  await queue.getByRole('button', { name: 'Close the queue' }).click()
  for (const title of [titles[2], titles[0]]) {
    await player.getByRole('button', { name: 'Next song' }).click()
    await player.getByRole('button', { name: 'Close the player' }).click()
    await expectPlaying(page)
    expect(await songPlaying(page)).toBe(title)
    await openPlayer(page)
  }
})

test('the end of a song starts the next one, and Repeat one repeats it', tag, async ({ page }) => {
  await playSongList(page, 3)
  await toTheEnd(page)
  await expect.poll(() => songPlaying(page), { message: 'the next song never started', timeout: 40_000 }).toBe(titles[1])
  await expectSound(page)
  const player = await openPlayer(page)
  await player.getByRole('button', { name: 'Repeat: off' }).click()
  await player.getByRole('button', { name: 'Repeat: all' }).click()
  await expect(player.getByRole('button', { name: 'Repeat: this song' })).toBeVisible()
  await player.getByRole('button', { name: 'Close the player' }).click()
  await toTheEnd(page)
  await expect.poll(async () => (await media(page))?.time ?? 999, { message: 'did not start over', timeout: 40_000 }).toBeLessThan(30)
  await expectPlaying(page)
  expect(await songPlaying(page)).toBe(titles[1])
})

/** Presses one of the lock screen's buttons */
const press = (page: Page, action: string, details: object = {}) => page.evaluate(([name, more]) => {
  const handler = (window as unknown as { __lock: Record<string, MediaSessionActionHandler | null> }).__lock[name as string]
  if (!handler) throw new Error(`the lock screen has no ${name as string} button`)
  handler({ action: name as MediaSessionAction, ...more as object })
}, [action, details] as const)

/** Goes to another page as a tap on a link would: no reload, so the music player stays as it is */
const goInApp = (page: Page, path: string) => page.evaluate(to => {
  history.pushState({}, '', to)
  dispatchEvent(new PopStateEvent('popstate'))
}, path)

const lockTitle = (page: Page) => page.evaluate(() => navigator.mediaSession.metadata?.title ?? '')

/** Where the song's own player stands, playing or not */
const songPlace = (page: Page) => page.evaluate(() => (window as unknown as { __song: HTMLMediaElement }).__song.currentTime)

test("the lock screen's buttons move the video, then the music (#258)", tag, async ({ page }) => {
  // An old song is left paused in the queue, which is what took the buttons from the video
  await playSongList(page, 2)
  await jumpTo(page, 40)
  await page.evaluate(() => {
    const w = window as unknown as { __song: HTMLMediaElement; __playing: () => HTMLMediaElement }
    w.__song = w.__playing()
  })
  await press(page, 'pause')
  await expect.poll(() => media(page), { message: 'the song did not pause' }).toBeNull()
  const left = await songPlace(page)

  await goInApp(page, `/watch/${content.video}`)
  await expectPlaying(page, { video: true })
  await audioOnlyButton(page).click()
  await expectPlaying(page)
  const video = await pageTitle(page).innerText()
  await expect.poll(() => lockTitle(page), { message: 'the lock screen does not show the video' }).toBe(video)
  await press(page, 'seekto', { seekTime: 200 })
  await expect.poll(async () => (await media(page))?.time ?? 0, { message: 'the video did not move' }).toBeGreaterThan(199)
  await press(page, 'pause')
  await expect.poll(() => media(page), { message: 'the video did not pause' }).toBeNull()
  await press(page, 'play')
  await expectPlaying(page)
  expect(await songPlace(page), "the video's buttons moved the song").toBeCloseTo(left, 0)

  // Switch without reloading: leave the video and play the old song again
  await side(page, 'Music')
  // No mini player yet: whatever was started last holds the bottom, and that was the video
  await page.getByRole('main').getByRole('button', { name: 'Play', exact: true }).click()
  await expectPlaying(page)
  await expect.poll(() => lockTitle(page), { message: 'the lock screen does not show the song again' }).toBe(titles[0])
  await press(page, 'seekto', { seekTime: 100 })
  await expect.poll(() => songPlace(page), { message: 'the song did not move' }).toBeGreaterThan(99)
  await press(page, 'pause')
  await expect.poll(() => media(page), { message: 'the song did not pause' }).toBeNull()
})
