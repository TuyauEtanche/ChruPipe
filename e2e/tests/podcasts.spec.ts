/** Podcasts: finding and following a show, and an episode's controls */
import type { Page } from '@playwright/test'
import { content } from '../content'
import { test, expect, api } from '../lib/fixtures'
import { openPlayer, songPlaying } from '../lib/app'
import { expectPlaying, media } from '../lib/media'

const tag = { tag: '@full' }
const showName = /America/

async function follow(page: Page) {
  const followed = await api<{ show: { id: number; title: string } }>(page.context().request, 'POST', '/podcasts/subscriptions', { url: content.podcastUrl, override: true })
  return followed.show
}

test('a show found by search is followed, listed and unfollowed', tag, async ({ page }) => {
  await page.goto(`/music/search?q=${encodeURIComponent("Dolly Parton's America")}&type=podcasts`)
  // Several shows share the name: whichever is listed first is the one followed
  await page.getByRole('main').getByRole('button', { name: 'Follow', exact: true }).first().click({ timeout: 60_000 })
  await expect(page.getByRole('main').getByText('Following', { exact: true })).toHaveCount(1, { timeout: 40_000 })
  await page.goto('/music?show=podcasts')
  await expect(page.getByRole('heading', { name: 'Your shows' })).toBeVisible()
  await page.getByRole('main').getByRole('link', { name: showName }).first().click()
  const title = await page.getByRole('heading', { level: 1 }).innerText({ timeout: 60_000 })
  page.on('dialog', dialog => void dialog.accept())
  await page.getByRole('button', { name: 'Following' }).click()
  await expect(page.getByRole('button', { name: 'Follow', exact: true })).toBeVisible()
  await page.goto('/music?show=podcasts')
  await expect(page.getByRole('navigation', { name: 'Show on Home' })).toBeVisible()
  await expect(page.getByRole('main').getByText(title, { exact: true })).toBeHidden()
})

test('an episode skips, changes speed, is marked, and shows in Continue listening', tag, async ({ page }) => {
  const show = await follow(page)
  await page.goto(`/music/podcast/${show.id}`)
  // Not the trailer, which is about a minute long: the test goes past 2 minutes
  await page.getByRole('main').getByRole('button', { name: /^Play (?!.*trailer)/i }).first().click({ timeout: 60_000 })
  await expectPlaying(page)
  const episode = await songPlaying(page)
  const player = await openPlayer(page)

  for (const direction of ['Forward', 'Back']) {
    const button = player.getByRole('button', { name: new RegExp(`^${direction} \\d+ seconds`) }).first()
    const seconds = Number((await button.getAttribute('aria-label'))!.match(/\d+/)![0])
    if (direction === 'Back') await page.evaluate(() => {
      (window as unknown as { __playing: () => HTMLMediaElement }).__playing().currentTime = 120
    })
    const before = (await media(page))!.time
    await button.click()
    const wanted = direction === 'Forward' ? seconds : -seconds
    // Both limits at once: it keeps playing, and a slow skip has not happened yet
    await expect(async () => {
      const moved = (await media(page))!.time - before
      expect(moved, `${direction} did not move by ${seconds} s`).toBeGreaterThan(wanted - 2)
      expect(moved, `${direction} moved too far`).toBeLessThan(wanted + 8)
    }).toPass({ timeout: 20_000 })
  }

  await player.getByRole('button', { name: /^Speed / }).click()
  await page.getByRole('dialog', { name: 'Speed' }).getByRole('button', { name: /^1\.5/ }).click()
  await expect.poll(() => page.evaluate(() => (window as unknown as { __playing: () => HTMLMediaElement }).__playing().playbackRate)).toBe(1.5)

  // Started: the server has a position, and Home offers to carry on
  await page.evaluate(() => { (window as unknown as { __playing: () => HTMLMediaElement }).__playing().currentTime = 200 })
  await expect.poll(async () => {
    const { items } = await api<{ items: { position: number }[] }>(page.context().request, 'GET', '/podcasts/progress')
    return Math.max(0, ...items.map(i => i.position))
  }, { timeout: 60_000, intervals: [2000] }).toBeGreaterThanOrEqual(200)
  await player.getByRole('button', { name: 'Pause', exact: true }).click()
  await page.goto('/music?show=podcasts')
  await expect(page.getByRole('heading', { name: 'Continue listening' })).toBeVisible()
  await expect(page.getByRole('main').getByText(episode, { exact: true }).first()).toBeVisible()

  await page.goto(`/music/podcast/${show.id}`)
  const more = page.getByRole('button', { name: `More options for ${episode}` })
  await more.click()
  await page.getByRole('menuitem', { name: 'Mark as played' }).click()
  await page.reload()
  await more.click()
  await page.getByRole('menuitem', { name: 'Mark as unplayed' }).click()
  await page.reload()
  await more.click()
  await expect(page.getByRole('menuitem', { name: 'Mark as played' })).toBeVisible()
})
