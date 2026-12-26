/** No field small enough for iPhone to zoom in on (#277). Chromium's phone: its pointer is a finger. */
import type { Page } from '@playwright/test'
import { content } from '../content'
import { test, expect } from '../lib/fixtures'

const pages = [
  '/', `/search?q=${encodeURIComponent(content.search)}&service=youtube`, '/library', '/settings',
  '/music/search?q=&type=songs', '/music/library',
]

const fields = (page: Page) => page.locator('input, select, textarea').evaluateAll(all => all
  .filter(e => !['hidden', 'file', 'checkbox', 'radio', 'range'].includes((e as HTMLInputElement).type) && e.getClientRects().length > 0)
  .map(e => ({ field: e.getAttribute('aria-label') ?? e.getAttribute('placeholder') ?? e.tagName, size: parseFloat(getComputedStyle(e).fontSize) })))

test('fields are big enough that iPhone does not zoom in', { tag: '@full' }, async ({ page }) => {
  let seen = 0
  for (const path of pages) {
    await page.goto(path)
    await page.waitForLoadState('networkidle').catch(() => {})
    const found = await fields(page)
    seen += found.length
    expect(found.filter(f => f.size < 16), path).toEqual([])
  }
  expect(seen, 'fields looked at').toBeGreaterThan(0)
})
