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
  // The player may swap its element just after loading (HLS that fails to decode gives way to the MP4, and
  // the new element waits for another tap, #272). Tap once it
  // has stayed the same for a few seconds, as a person would tap the player they see
  const video = page.locator('video')
  const state = () => video.evaluate((v: HTMLVideoElement) => ({ source: v.currentSrc, loaded: v.readyState > 0 }))
  await expect(async () => {
    const before = await state()
    await page.waitForTimeout(3000)
    expect(await state()).toEqual(before)
    expect(before.loaded, 'the recording never loaded').toBe(true)
  }).toPass({ timeout: 60_000 })
  await video.evaluate((v: HTMLVideoElement) => v.play())
  await expectPlaying(page, { video: true })
  await expectSound(page)
})
