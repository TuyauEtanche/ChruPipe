/** Songs you keep: search, like, playlists, saved albums */
import { content } from '../content'
import { test, expect } from '../lib/fixtures'
import { side, songPlaying } from '../lib/app'
import { expectPlaying, expectSound } from '../lib/media'

const rows = /^More for /
const tag = { tag: '@full' }

/** The songs a search lists, by title */
async function search(page: import('@playwright/test').Page) {
  await page.goto(`/music/search?q=${encodeURIComponent(content.musicSearch)}&type=songs`)
  const more = page.getByRole('main').getByRole('button', { name: rows })
  await expect(more.first()).toBeVisible({ timeout: 40_000 })
  return (await more.evaluateAll(buttons => buttons.map(b => b.getAttribute('aria-label')!)))
    .map(label => label.replace(rows, ''))
}

test('a searched song plays with sound, and stays through Videos and back', tag, async ({ page }) => {
  await page.goto('/music/search')
  await page.getByRole('textbox', { name: 'Search music' }).fill(content.musicSearch)
  await page.getByRole('textbox', { name: 'Search music' }).press('Enter')
  const more = page.getByRole('main').getByRole('button', { name: rows }).first()
  await expect(more).toBeVisible({ timeout: 40_000 })
  const title = (await more.getAttribute('aria-label'))!.replace(rows, '')
  await page.getByRole('main').getByRole('button', { name: new RegExp('^' + title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) }).first().click()
  await expectSound(page)
  expect(await songPlaying(page)).toBe(title)
  await side(page, 'Videos')
  await expect(page).not.toHaveURL(/\/music/)
  await expectPlaying(page)
  await side(page, 'Music')
  await expect(page).toHaveURL(/\/music/)
  await expectPlaying(page)
  expect(await songPlaying(page)).toBe(title)
})

test('a liked song stays in Liked songs until unliked', tag, async ({ page }) => {
  const [title] = await search(page)
  await page.getByRole('button', { name: `More for ${title}` }).first().click()
  await page.getByRole('menuitem', { name: 'Like', exact: true }).click()
  await page.goto('/music/liked')
  await expect(page.getByRole('button', { name: `More for ${title}` })).toBeVisible()
  await page.reload()
  await page.getByRole('button', { name: `More for ${title}` }).click()
  await page.getByRole('menuitem', { name: 'Remove from liked songs' }).click()
  await expect(page.getByRole('button', { name: `More for ${title}` })).toBeHidden()
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Liked songs' })).toBeVisible()
  await expect(page.getByRole('button', { name: `More for ${title}` })).toBeHidden()
})

test('a music playlist is made, filled, reordered, shortened and deleted', tag, async ({ page }) => {
  await page.goto('/music/library')
  await page.getByRole('main').getByRole('button', { name: 'Create', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: /Build a playlist/ }).click()
  await page.getByRole('textbox', { name: 'Playlist name' }).fill('e2e')
  await page.getByRole('button', { name: 'Create playlist' }).click()
  await expect(page).toHaveURL(/\/music\/playlist\/\d+/)
  const list = new URL(page.url()).pathname

  const [first, second] = [...new Set(await search(page))]
  for (const title of [first, second]) {
    await page.getByRole('button', { name: `More for ${title}` }).first().click()
    await page.getByRole('menuitem', { name: 'Add to playlist' }).click()
    await page.getByRole('dialog', { name: 'Add to playlist' }).getByRole('button', { name: /^e2e/ }).click()
    await expect(page.getByRole('dialog', { name: 'Add to playlist' })).toBeHidden()
  }

  await page.goto(list)
  const songs = () => page.getByRole('main').getByRole('button', { name: rows })
    .evaluateAll(buttons => buttons.map(b => b.getAttribute('aria-label')!.replace(/^More for /, '')))
  await expect.poll(songs).toEqual([first, second])
  await page.getByRole('button', { name: 'Edit playlist' }).click()
  await page.getByRole('button', { name: `Move ${second} up` }).click()
  await expect.poll(songs).toEqual([second, first])
  await page.getByRole('button', { name: `Remove ${second}`, exact: true }).click()
  await expect.poll(songs).toEqual([first])
  await page.reload()
  await expect.poll(songs).toEqual([first])
  await page.getByRole('button', { name: 'Edit playlist' }).click()
  await page.getByRole('button', { name: 'Delete playlist' }).click()
  await page.getByRole('button', { name: 'Tap again to delete this playlist' }).click()
  await expect(page).not.toHaveURL(new RegExp(list))
  await page.goto('/music/library')
  await expect(page.getByRole('heading', { name: 'Your Library' })).toBeVisible()
  await expect(page.getByRole('main').getByText('e2e', { exact: true })).toBeHidden()
})

test('a saved album shows in Your Library', tag, async ({ page }) => {
  await page.goto(`/music/collection?url=${encodeURIComponent(content.album)}`)
  const title = await page.getByRole('heading', { level: 1 }).innerText({ timeout: 60_000 })
  await page.getByRole('button', { name: 'Save to your library' }).click()
  await expect(page.getByRole('button', { name: 'Remove from your library' })).toBeVisible()
  await page.goto('/music/library')
  await expect(page.getByRole('main').getByText(title, { exact: true }).first()).toBeVisible()
  await page.getByRole('main').getByText(title, { exact: true }).first().click()
  await page.getByRole('button', { name: 'Remove from your library' }).click()
  await page.goto('/music/library')
  await expect(page.getByRole('heading', { name: 'Your Library' })).toBeVisible()
  await expect(page.getByRole('main').getByText(title, { exact: true })).toBeHidden()
})
