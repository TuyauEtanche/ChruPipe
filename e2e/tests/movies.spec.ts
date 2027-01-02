/**
 * The Movies & TV side (#328): a title's page plays through a ticket, jumps, and offers to resume.
 * The title is the development copy's own test clip (DevTestAddon.kt), so no add-on outside is asked for it.
 */
import { test, expect, api } from '../lib/fixtures'
import { expectPlaying, expectSound } from '../lib/media'

test('a Movies & TV title plays, jumps and resumes', async ({ page }) => {
  const request = page.context().request
  await api(request, 'PUT', '/profile/sides/movies', { enabled: true })
  try {
    await page.goto('/movies')
    await expect(page.getByRole('heading', { name: 'Classic films' })).toBeVisible()
    await page.goto('/movies/title/movie/sctest1')
    await expect(page.getByRole('heading', { name: 'StaveCast test clip' })).toBeVisible()
    await page.getByRole('button', { name: /^(Play$|Resume at)/ }).click()
    await expectPlaying(page, { video: true })
    await expectSound(page)
    const video = page.locator('video')
    await video.evaluate((v: HTMLVideoElement) => { v.currentTime = 25 })
    await expectPlaying(page, { video: true })
    await video.evaluate((v: HTMLVideoElement) => v.pause())
    await page.goto('/movies/library')
    await expect(page.getByRole('main').getByText('StaveCast test clip').first()).toBeVisible()
    await page.goto('/movies/title/movie/sctest1')
    await expect(page.getByRole('button', { name: /^Resume at / })).toBeVisible()
  } finally {
    // The other tests know only the Videos and Music switch
    await api(request, 'PUT', '/profile/sides/movies', { enabled: false })
  }
})
