import { content } from '../content'
import { test, expect, knownFailure } from '../lib/fixtures'
import { expectPlaying } from '../lib/media'

test('a video moves to a second device and back', async ({ page, newDevice }, testInfo) => {
  const second = await newDevice()
  await second.goto('/')
  await page.goto(`/watch/${content.video}`)
  await expectPlaying(page, { video: true })
  await page.getByRole('button', { name: 'Play on another device' }).click()
  const picker = page.getByRole('dialog', { name: 'Choose a device' })
  await picker.getByRole('button').filter({ hasText: 'Connected' }).first().click()

  await expectPlaying(second, { video: true })
  // #237: the page it was sent from never becomes the remote
  const remote = await knownFailure(testInfo, 237, () => expect(page.getByText(/^Playing on /).first()).toBeVisible())
  if (!remote) return
  await page.getByRole('button', { name: 'Play here instead' }).click()
  await expectPlaying(page, { video: true })
})
