/** The profile itself: no admin area, its own data in the export, and signing out */
import { readFile } from 'node:fs/promises'
import { content } from '../content'
import { test, expect, api, session } from '../lib/fixtures'

const tag = { tag: '@full' }

test('a normal profile cannot open the admin area', tag, async ({ page }) => {
  await page.goto('/admin/profiles')
  await expect(page).toHaveURL(/\/settings/)
  await expect(page.getByRole('heading', { name: 'Admin' })).toBeHidden()
  const response = await page.context().request.get(`${session.url}/api/users`)
  expect(response.status()).toBe(403)
})

test("the export holds the profile's own data", tag, async ({ page }) => {
  const request = page.context().request
  await api(request, 'POST', '/watchlist', { videoId: content.video, title: 'e2e export', uploader: 'e2e', thumbnailUrl: '', duration: 60 })
  await api(request, 'POST', '/playlists', { name: 'e2e' })
  await page.goto('/settings/privacy')
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export', exact: true }).click(),
  ])
  const data = JSON.parse(await readFile((await download.path())!, 'utf8')) as {
    watchlist: { videoId: string; title: string }[]; playlists: { name: string }[]
  }
  expect(data.watchlist.map(w => w.title)).toContain('e2e export')
  expect(data.playlists.map(p => p.name)).toContain('e2e')
})

// Ends the runner's second sign-in, so the other tests stay signed in
test('signing out leads to the sign-in page', tag, async ({ browser, contextOptions }) => {
  expect(session.spare?.length, 'the runner gave no second session').toBeTruthy()
  const context = await browser.newContext({ ...contextOptions, baseURL: session.url, serviceWorkers: 'block' })
  try {
    await context.addCookies(session.spare!)
    const page = await context.newPage()
    await page.goto('/settings/account')
    await page.getByRole('button', { name: 'Sign out' }).click()
    await expect(page.getByRole('heading', { name: 'Sign in to StaveCast' })).toBeVisible()
    await page.reload()
    await expect(page.getByRole('heading', { name: 'Sign in to StaveCast' })).toBeVisible()
    expect((await context.request.get(`${session.url}/api/history`)).status()).toBe(401)
  } finally {
    await context.close()
  }
})
