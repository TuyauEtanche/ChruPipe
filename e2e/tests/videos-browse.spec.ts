/** Finding videos: search, a channel, comments, a video that isn't there */
import { content } from '../content'
import { test, expect } from '../lib/fixtures'
import { openVideo, pageTitle } from '../lib/app'
import { expectPlaying } from '../lib/media'

const cards = /^More for /

test('search suggests while typing, and a result opens and plays', { tag: '@full' }, async ({ page }) => {
  await page.goto('/search')
  await page.getByRole('textbox', { name: 'Search videos' }).pressSequentially(content.search.slice(0, -4), { delay: 50 })
  const suggestions = page.getByRole('listbox', { name: 'Search suggestions' }).getByRole('option')
  await expect(suggestions.filter({ hasText: /blender/i }).first()).toBeVisible()
  await page.getByRole('textbox', { name: 'Search videos' }).fill(content.search)
  await page.getByRole('textbox', { name: 'Search videos' }).press('Enter')
  const first = page.getByRole('button', { name: cards }).first()
  await expect(first).toBeVisible({ timeout: 40_000 })
  const title = (await first.getAttribute('aria-label'))!.replace(cards, '')
  await page.getByRole('heading', { name: title, exact: true }).first().click()
  await expect(pageTitle(page)).toHaveText(title, { timeout: 40_000 })
  await expectPlaying(page, { video: true })
})

test('a channel switches tabs and loads more videos on scroll', { tag: '@full' }, async ({ page }) => {
  await page.goto(`/channel?url=${encodeURIComponent(content.channelUrl)}`)
  const videos = page.getByRole('button', { name: cards })
  await expect(videos.first()).toBeVisible({ timeout: 40_000 })
  const firstPage = await videos.count()
  await expect.poll(async () => {
    await videos.last().scrollIntoViewIfNeeded()
    await page.mouse.wheel(0, 2000)
    return videos.count()
  }, { message: 'no more videos loaded', timeout: 40_000 }).toBeGreaterThan(firstPage)
  await page.getByRole('tab', { name: 'Playlists' }).click()
  await expect(page.getByRole('tab', { name: 'Playlists' })).toHaveAttribute('aria-selected', 'true')
  await expect(videos).toHaveCount(0, { timeout: 40_000 })
  await page.getByRole('tab', { name: 'Videos' }).click()
  await expect(videos.first()).toBeVisible({ timeout: 40_000 })
})

test('comments show under a video', { tag: '@full' }, async ({ page }) => {
  await openVideo(page, content.video)
  await page.getByRole('button', { name: /^Show Comments/ }).click()
  await expect(page.getByRole('button', { name: /^Hide Comments \(\d+\)/ })).toBeVisible({ timeout: 40_000 })
  await expect(page.getByText('No comments available.')).toBeHidden()
})

test("a video that doesn't exist says so", { tag: '@full' }, async ({ page }) => {
  await page.goto('/watch/aaaaaaaaaaa')
  await expect(page.getByText(/unavailable|not available|isn't available|Could not load video/i).first()).toBeVisible({ timeout: 60_000 })
  await expect(page.getByText('Loading video...')).toBeHidden()
})
