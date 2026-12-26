/** Audio only is heard, not just counting seconds */
import type { Page } from '@playwright/test'
import { content } from '../content'
import { test, expect } from '../lib/fixtures'
import { audioOnlyButton, jumpTo, openVideo, pauseVideo, resumeVideo, playableSuggestion } from '../lib/app'
import { expectPlaying, expectSound, media } from '../lib/media'

async function expectNoPicture(page: Page) {
  await expect.poll(async () => (await media(page))?.width, { message: 'still showing a picture', timeout: 40_000 }).toBe(0)
}

/** Turns Audio only on or off and checks that it carries on from the same place */
async function switchAudioOnly(page: Page, on: boolean) {
  const before = (await media(page))!.time
  const tapped = Date.now()
  await audioOnlyButton(page).click()
  if (on) await expectNoPicture(page)
  else await expectPlaying(page, { video: true })
  const after = (await expectPlaying(page)).time
  const passed = (Date.now() - tapped) / 1000
  expect(after, 'went back').toBeGreaterThan(before - 5)
  expect(after, 'jumped ahead').toBeLessThan(before + passed + 5)
}

test('Audio only on and off keeps the sound and the place', async ({ page }) => {
  await openVideo(page, content.video)
  await expectSound(page)
  await switchAudioOnly(page, true)
  await expectSound(page)
  await switchAudioOnly(page, false)
  await expectSound(page)
})

test('a video opened with Audio only already on has sound', async ({ page }) => {
  await openVideo(page, content.video)
  await audioOnlyButton(page).click()
  await expectNoPicture(page)
  await openVideo(page, content.video)
  await expectNoPicture(page)
  await expectSound(page)
})

test('Up next in Audio only has sound and no picture', async ({ page }) => {
  await openVideo(page, content.video)
  await playableSuggestion(page)
  await audioOnlyButton(page).click()
  await expectNoPicture(page)
  await expectPlaying(page)
  await jumpTo(page, -5)
  await expect(page).not.toHaveURL(new RegExp(content.video), { timeout: 40_000 })
  await expectSound(page)
  await expectNoPicture(page)
})

test('Audio only has sound again after a pause', async ({ page }) => {
  await openVideo(page, content.video)
  await audioOnlyButton(page).click()
  await expectNoPicture(page)
  await expectPlaying(page)
  await pauseVideo(page)
  await expect.poll(() => media(page), { message: 'did not pause' }).toBeNull()
  await page.waitForTimeout(10_000)
  await resumeVideo(page)
  await expectSound(page)
})

test('Audio only plays a sound playlist, past the first megabyte (#239)', async ({ page }) => {
  await openVideo(page, content.video)
  const asked: URL[] = []
  page.on('request', request => {
    const url = new URL(request.url())
    const link = url.pathname === '/api/proxy' ? url.searchParams.get('url') : null
    if (link) asked.push(new URL(link))
  })
  await audioOnlyButton(page).click()
  await expectNoPicture(page)
  await expectPlaying(page)
  // 233 and 234 are the sound-only playlists; the picture's own requests can't pass for one
  expect(asked.some(link => /\/itag\/23[34]\//.test(link.href)), 'no sound playlist was asked for').toBe(true)
  expect(asked.filter(link => link.searchParams.get('mime')?.startsWith('audio')).length, 'a plain sound file was asked for').toBe(0)
  // YouTube refuses some plain files only after about a megabyte. A silent player with a moving timer
  // is Safari behaviour as far as we know; Chromium stops instead.
  await jumpTo(page, 150)
  await expectSound(page)
})
