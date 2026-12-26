/** The live library (#162): a change on one device shows on another without a reload */
import { content } from '../content'
import { test, expect } from '../lib/fixtures'
import { choose, firstSuggestion, openVideo } from '../lib/app'

test('Watch later follows along on a second device, also with remote playback off', async ({ page, newDevice }) => {
  const second = await newDevice()
  await second.goto('/watchlist')
  await expect(second.getByText('Nothing saved to watch later')).toBeVisible()
  await openVideo(page, content.video)
  const video = await firstSuggestion(page)
  const listed = second.getByRole('main').getByText(video.title, { exact: true })
  const save = () => choose(page, video.menu, 'Watch later')

  await save()
  await expect(listed).toBeVisible()
  // Removed through the app's API from the first device: the second one is only told
  const remove = async () => {
    const items = await (await page.request.get('/api/watchlist')).json() as { id: number }[]
    for (const item of items) await page.request.delete(`/api/watchlist/${item.id}`, { headers: { 'X-Requested-With': 'ChruPipe' } })
  }
  await remove()
  await expect(listed).toBeHidden()

  await second.evaluate(() => localStorage.setItem('chrupipe-connect-enabled', 'off'))
  await second.reload()
  await expect(second.getByText('Nothing saved to watch later')).toBeVisible()
  await expect.poll(async () => (await (await page.request.get('/api/connect')).json() as { devices: unknown[] }).devices.length,
    { message: 'the second device is still listed', timeout: 60_000 }).toBe(1)
  await save()
  await expect(listed).toBeVisible()
  await remove()
  await expect(listed).toBeHidden()
})
