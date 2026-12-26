import { content } from '../content'
import { test, expect } from '../lib/fixtures'
import { expectPlaying, media } from '../lib/media'

test('a video moves to a second device and back', async ({ page, newDevice }) => {
  const second = await newDevice()
  await second.goto('/')
  await page.goto(`/watch/${content.video}`)
  await expectPlaying(page, { video: true })
  await page.getByRole('button', { name: 'Play on another device' }).click()
  const picker = page.getByRole('dialog', { name: 'Choose a device' })
  await picker.getByRole('button').filter({ hasText: 'Connected' }).first().click()

  await expectPlaying(second, { video: true })
  // Only the remote card has this button (the bar at the bottom also says "Playing on …")
  const takeBack = page.getByRole('button', { name: 'Play here instead' })
  await expect(takeBack).toBeVisible()
  await takeBack.click()
  await expectPlaying(page, { video: true })
  await expect.poll(() => media(second), { message: 'the second device is still playing' }).toBeNull()
  await expect(takeBack).toBeHidden()
})
