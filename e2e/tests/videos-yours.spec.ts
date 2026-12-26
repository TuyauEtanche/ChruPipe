/** What a profile keeps: the ⋮ menu, Watch later, playlists, subscriptions */
import { content } from '../content'
import { test, expect, api } from '../lib/fixtures'
import { choose, firstSuggestion, openVideo, pageTitle, toTheEnd } from '../lib/app'
import { expectPlaying } from '../lib/media'

test('Play next queues a video and it plays next', async ({ page }) => {
  await openVideo(page, content.video)
  const next = await firstSuggestion(page)
  await choose(page, next.menu, 'Play next')
  await expect(page.getByRole('region', { name: 'Queue' })).toContainText(next.title)
  await toTheEnd(page)
  await expect(page.getByRole('dialog', { name: 'Up next' })).toContainText('Next in your queue')
  await expect(pageTitle(page)).toHaveText(next.title, { timeout: 40_000 })
  await expectPlaying(page)
})

test('Watch later adds and removes', { tag: '@full' }, async ({ page }) => {
  await openVideo(page, content.video)
  const video = await firstSuggestion(page)
  await choose(page, video.menu, 'Watch later')
  await expect(page.getByRole('status').filter({ hasText: 'Added to Watch later' })).toBeVisible()
  await page.goto('/watchlist')
  await expect(page.getByText(video.title, { exact: true })).toBeVisible()
  await choose(page, page.getByRole('button', { name: `More for ${video.title}` }), 'Remove from Watch later')
  // Only the list: the closing menu still shows the title for a moment
  await expect(page.getByRole('main').getByText(video.title, { exact: true })).toBeHidden()
  await page.reload()
  await expect(page.getByText('Nothing saved to watch later')).toBeVisible()
})

test('hiding a suggestion removes its card, and Undo brings it back', { tag: '@full' }, async ({ page }) => {
  await openVideo(page, content.video)
  const video = await firstSuggestion(page)
  const card = page.getByRole('button', { name: `More for ${video.title}` })
  await choose(page, card, 'Hide this video')
  await expect(card).toBeHidden()
  // Saved, not only gone from this screen
  await page.reload()
  await expect(page.getByRole('button', { name: /^More for / }).first()).toBeVisible({ timeout: 40_000 })
  await expect(card).toBeHidden()
  await api(page.context().request, 'DELETE', `/videos/hidden?id=${encodeURIComponent((await api<string[]>(page.context().request, 'GET', '/videos/hidden/ids'))[0])}`)
  await page.reload()
  await choose(page, card, 'Hide this video')
  await expect(card).toBeHidden()
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(card).toBeVisible()
  await page.reload()
  await expect(card).toBeVisible({ timeout: 40_000 })
})

test('a playlist is made, played in order, shortened and deleted', async ({ page }) => {
  await openVideo(page, content.video)
  const first = await pageTitle(page).innerText()
  await page.getByRole('button', { name: 'Playlist', exact: true }).click()
  await page.getByRole('button', { name: 'New playlist', exact: true }).click()
  await page.getByRole('textbox', { name: 'Playlist name' }).fill('e2e')
  await page.getByRole('button', { name: 'Create & add', exact: true }).click()
  await expect(page.getByRole('button', { name: /e2e .*Added/ })).toBeVisible()
  await page.getByRole('button', { name: 'Close', exact: true }).click()
  const second = await firstSuggestion(page)
  await choose(page, second.menu, 'Add to playlist')
  await page.getByRole('dialog').getByRole('button', { name: /e2e/ }).click()
  await expect(page.getByRole('dialog').getByRole('button', { name: /e2e .*Added/ })).toBeVisible()

  await page.goto('/library')
  await page.getByText('e2e', { exact: true }).first().click()
  await expect(page.getByText('2 videos', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Play all', exact: true }).click()
  await expect(pageTitle(page)).toHaveText(first, { timeout: 40_000 })
  await expectPlaying(page)
  await toTheEnd(page)
  await expect(pageTitle(page)).toHaveText(second.title, { timeout: 40_000 })
  await expectPlaying(page)

  await page.goto('/library')
  await page.getByText('e2e', { exact: true }).first().click()
  await page.getByRole('button', { name: `Remove ${second.title} from playlist` }).click()
  await expect(page.getByText('1 videos', { exact: true })).toBeVisible()
  page.once('dialog', dialog => void dialog.accept())
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('button', { name: 'Delete playlist', exact: true }).click()
  await expect(page).toHaveURL(/\/library$/)
  await expect(page.getByText('e2e', { exact: true })).toBeHidden()
})

test('subscribing on a channel lists it, unsubscribing removes it', { tag: '@full' }, async ({ page }) => {
  await page.goto(`/channel?url=${encodeURIComponent(content.channelUrl)}`)
  const name = await pageTitle(page).innerText({ timeout: 40_000 })
  await page.getByRole('button', { name: 'Subscribe', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Unsubscribe', exact: true })).toBeVisible()
  await page.goto('/subscriptions')
  await expect(page.getByText(name, { exact: true }).first()).toBeVisible()
  await page.goBack()
  await page.getByRole('button', { name: 'Unsubscribe', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Subscribe', exact: true })).toBeVisible()
  await page.goto('/subscriptions')
  await expect(page.getByText('No subscriptions yet')).toBeVisible()
})
