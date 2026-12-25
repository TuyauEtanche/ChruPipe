/** Every main page opens: its content shows, nothing threw, no 5xx, nothing wider than the screen */
import type { Page } from '@playwright/test'
import { content } from '../content'
import { test, expect } from '../lib/fixtures'

async function check(page: Page, path: string, shows: (page: Page) => ReturnType<Page['locator']>) {
  await page.goto(path)
  await expect(shows(page).first()).toBeVisible()
  await page.waitForLoadState('networkidle').catch(() => {})
  const overflow = await page.evaluate(() => {
    const main = document.querySelector('main') ?? document.documentElement
    return Math.max(main.scrollWidth - main.clientWidth, document.documentElement.scrollWidth - window.innerWidth)
  })
  expect(overflow, 'pixels wider than the screen').toBeLessThanOrEqual(1)
}

const heading = (name: string | RegExp) => (page: Page) => page.getByRole('heading', { name })

const pages: [string, string, (page: Page) => ReturnType<Page['locator']>][] = [
  // A new profile follows nobody, so Home says so instead of listing videos
  ['Home', '/', page => page.getByRole('heading', { name: 'New for you' }).or(page.getByRole('button', { name: /popular/i }))],
  ['Popular', '/popular', heading(/Trending/)],
  ['Search', `/search?q=${encodeURIComponent(content.search)}&service=youtube`, page => page.locator('main h3')],
  ['Channel', `/channel?url=${encodeURIComponent(content.channelUrl)}`, page => page.locator('main h1')],
  ['Library', '/library', heading('Library')],
  ['Music Home', '/music', page => page.getByRole('navigation', { name: 'Show on Home' })],
  ['Music Search', `/music/search?q=${encodeURIComponent(content.musicSearch)}&type=songs`, page => page.getByRole('button', { name: /^More for / })],
  ['Music Library', '/music/library', heading('Your Library')],
  ['Artist', `/music/artist/${content.artist}`, heading('Top songs')],
  ['Album', `/music/collection?url=${encodeURIComponent(content.album)}`, page => page.locator('main').getByRole('button', { name: 'Shuffle' })],
  // The test profile follows nothing at this point, so the filter offers to find shows
  ['Podcasts', '/music?show=podcasts', page => page.getByRole('link', { name: 'Find podcasts' })],
  ['Settings', '/settings', heading('Settings')],
]

for (const [name, path, shows] of pages) {
  test(`${name} opens`, async ({ page, seen }) => {
    await check(page, path, shows)
    expect(seen.pageErrors, 'errors thrown by the page').toEqual([])
    expect(seen.serverErrors, 'server errors').toEqual([])
  })
}
