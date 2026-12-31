import { content } from '../content'
import { test, expect } from '../lib/fixtures'
import { queueNextVideo } from '../lib/app'
import { expectPlaying, expectSound, media } from '../lib/media'

test('a video moves to a second device and back', async ({ page, newDevice }) => {
  const second = await newDevice()
  await second.goto('/')
  await page.goto(`/watch/${content.video}`)
  await expectPlaying(page, { video: true })
  await page.getByRole('button', { name: 'Play on another device' }).click()
  const picker = page.getByRole('dialog', { name: 'Choose a device' })
  await picker.getByRole('button').filter({ hasText: 'Connected' }).first().click()

  await expectPlaying(second, { video: true })
  await expectSound(second)
  // Only the remote card has this button (the bar at the bottom also says "Playing on …")
  const takeBack = page.getByRole('button', { name: 'Play here instead' })
  await expect(takeBack).toBeVisible()
  await takeBack.click()
  await expectPlaying(page, { video: true })
  await expectSound(page)
  await expect.poll(() => media(second), { message: 'the second device is still playing' }).toBeNull()
  await expect(takeBack).toBeHidden()
})

test("the remote's buttons act on the other device", { tag: '@full' }, async ({ page, newDevice }) => {
  await queueNextVideo(page)
  const second = await newDevice()
  await second.goto('/')
  await page.goto(`/watch/${content.video}`)
  await expectPlaying(page, { video: true })
  await page.getByRole('button', { name: 'Play on another device' }).click()
  await page.getByRole('dialog', { name: 'Choose a device' }).getByRole('button').filter({ hasText: 'Connected' }).first().click()
  await expectPlaying(second, { video: true })
  const remote = page.getByRole('main')

  await remote.getByRole('button', { name: 'Pause', exact: true }).click()
  await expect.poll(() => media(second), { message: 'the other device did not pause' }).toBeNull()
  await remote.getByRole('button', { name: 'Play', exact: true }).click()
  await expectPlaying(second, { video: true })

  // Within 5 seconds: playing alone gets no further than that, so only the button explains the jump
  const at = async () => (await media(second))?.time ?? NaN
  let from = await at()
  await remote.getByRole('button', { name: 'Forward 10 seconds' }).click()
  await expect.poll(async () => await at() - from, { message: 'the other device did not move', timeout: 5000, intervals: [250] }).toBeGreaterThan(9)
  from = await at()
  await remote.getByRole('button', { name: 'Back 10 seconds' }).click()
  await expect.poll(async () => await at() - from, { message: 'the other device did not move back', timeout: 5000, intervals: [250] }).toBeLessThan(-5)

  await remote.getByRole('button', { name: /^Next: / }).click()
  await expect(second).toHaveURL(new RegExp(content.nextVideo), { timeout: 40_000 })
  await expectPlaying(second, { video: true })
})
