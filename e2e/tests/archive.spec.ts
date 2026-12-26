/** The Archive side: its list opens, and a recording plays with sound */
import { test, expect, api } from '../lib/fixtures'
import { expectSound, expectPlaying } from '../lib/media'

test('an Archive recording opens from the list and plays with sound', { tag: '@full' }, async ({ page }) => {
  await api(page.context().request, 'PUT', '/profile/sides/archive', { enabled: true })
  await page.goto('/archive')
  await expect(page.getByRole('heading', { name: 'Newest VODs' })).toBeVisible()
  const first = page.getByRole('main').getByRole('heading', { level: 3 }).first()
  await expect(first, 'Dev has no Archive recording for this profile').toBeVisible({ timeout: 60_000 })
  await first.click()
  await expect(page).toHaveURL(/\/archive\/[^/]+\/.+/)
  // A recording waits for its own Play button, which is the browser's and out of a test's reach: play() is its tap
  // Only once it has the recording: the element shown before that is replaced
  const video = page.locator('video')
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState), { message: 'the recording never loaded', timeout: 60_000 }).toBeGreaterThan(0)
  await video.evaluate((v: HTMLVideoElement) => v.play())
  await expectPlaying(page, { video: true })
  await expectSound(page)
})
