/** Two devices playing at once: the bar, the choice and the picked device (#162) */
import type { Page } from '@playwright/test'
import { content } from '../content'
import { test, expect } from '../lib/fixtures'
import { playSongList } from '../lib/app'
import { expectPlaying, media } from '../lib/media'

const bar = (page: Page) => page.getByRole('region', { name: 'Another device is playing' })

/** A video on the first device, then another opened on the second */
async function twoVideos(page: Page, second: Page) {
  await second.goto('/')
  await page.goto(`/watch/${content.video}`)
  await expectPlaying(page, { video: true })
  await second.goto(`/watch/${content.nextVideo}`)
  await expectPlaying(second, { video: true })
}

test('both play and the bar asks; "Keep both" is remembered', async ({ page, newDevice }) => {
  const second = await newDevice()
  await twoVideos(page, second)
  await second.waitForTimeout(10_000)
  await expectPlaying(page, { video: true })
  await expectPlaying(second, { video: true })
  await bar(second).getByRole('button', { name: 'Keep both' }).click()
  await expect(bar(second)).toBeHidden()
  await expect(bar(page)).toBeHidden()
  await expectPlaying(page, { video: true })

  await second.reload()
  await expectPlaying(second, { video: true })
  await second.waitForTimeout(5000)
  await expect(bar(second)).toBeHidden()
  await expectPlaying(page, { video: true })
})

test('"Pause it there" stops the other, Undo and the switch work', async ({ page, newDevice }) => {
  const second = await newDevice()
  await twoVideos(page, second)
  await bar(second).getByRole('button', { name: 'Pause it there' }).click()
  await expect.poll(() => media(page), { message: 'the first device is still playing' }).toBeNull()
  await expect(page.getByRole('region', { name: 'Paused by another device' })).toBeVisible()

  await second.getByRole('button', { name: 'Undo' }).click()
  await expectPlaying(page, { video: true })
  await expectPlaying(second, { video: true })

  await second.getByRole('button', { name: 'Play on another device' }).click()
  const picker = second.getByRole('dialog', { name: 'Choose a device' })
  const one = picker.getByRole('switch', { name: 'Play on one device at a time' })
  await expect(one).not.toBeChecked()
  await one.click()
  await expect(one).toBeChecked()
  await expect.poll(() => media(page), { message: 'switching on did not pause the first device' }).toBeNull()
  await picker.getByRole('button', { name: 'Close' }).click()

  // A song on the first stops the video on the second, and Undo there plays both
  await playSongList(page, 1)
  await expect.poll(() => media(second), { message: 'the song did not stop the video' }).toBeNull()
  await expect(page.getByRole('status').filter({ hasText: 'Paused on' })).toBeVisible()
  await page.getByRole('button', { name: 'Undo' }).click()
  await expectPlaying(second, { video: true })
  await expectPlaying(page)
})

test('a picked idle device gets the next video opened', async ({ page, newDevice }) => {
  const second = await newDevice()
  await second.goto('/')
  await page.goto('/')
  await page.getByRole('button', { name: /devices connected\. Choose a device/ }).click()
  await page.getByRole('dialog', { name: 'Choose a device' }).getByRole('button').filter({ hasText: 'Connected' }).first().click()
  await page.goto(`/watch/${content.video}`)
  await expectPlaying(second, { video: true })
})
