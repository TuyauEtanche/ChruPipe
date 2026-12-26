/** Saving to the device and on the server, and playing with no connection. Needs downloads on for the profile. */
import type { APIRequestContext, Page } from '@playwright/test'
import { content } from '../content'
import { api } from '../lib/fixtures'
import { goInApp, jumpTo, pageTitle, playSongList } from '../lib/app'
import { expectPlaying, expectSound } from '../lib/media'
import { expect, test } from '../lib/offline'

const tag = { tag: '@full' }
const GIGABYTE = 1024 ** 3

const usage = (request: APIRequestContext) =>
  api<{ canDownload: boolean; usedBytes: number; quotaBytes: number | null }>(request, 'GET', '/downloads/usage')

/**
 * The test leaves no copy on the server: nothing listed, and the space used is back to what it was before. Not
 * simply 0: a copy an earlier, cut-off run had made for a phone stays unlisted for a day.
 */
async function expectNothingLeft(request: APIRequestContext, before: number) {
  await expect.poll(async () => ({
    listed: (await api<unknown[]>(request, 'GET', '/downloads')).length,
    used: (await usage(request)).usedBytes,
  }), { message: 'a copy stays on the server', timeout: 60_000, intervals: [2000] }).toEqual({ listed: 0, used: before })
}

/** "On this device" folds its categories: opens one */
const unfold = (page: Page, name: 'Songs' | 'Videos') => page.getByRole('button', { name: new RegExp(`^${name} · \\d`) }).click()

test('a saved song plays with no connection, and is removed', tag, async ({ offlineApp }) => {
  const { page } = offlineApp
  const { title } = content.songs[0]
  await playSongList(page, 1)
  await page.getByRole('button', { name: `More for ${title}` }).first().click()
  await page.getByRole('menuitem', { name: 'Download to device' }).click()
  // No reload here: it could cut the save
  await goInApp(page, '/offline')
  await expect(page.getByRole('button', { name: /^Songs · 1/ })).toBeVisible({ timeout: 90_000 })

  const offline = await offlineApp.goOffline()
  await expect(page.getByRole('status').filter({ hasText: "You're offline." })).toBeVisible()
  await unfold(page, 'Songs')
  await page.getByRole('main').getByRole('button', { name: 'Play', exact: true }).click()
  await expectSound(page)
  expect(offline.answers(), 'answers from the server while offline').toEqual([])

  await page.getByRole('button', { name: `More for ${title}` }).click()
  await page.getByRole('menuitem', { name: 'Remove from device' }).click()
  // Removing takes a moment: reload only once it has left the screen
  await expect(page.getByRole('button', { name: /^Songs · / })).toBeHidden()
  await page.reload()
  await expect(page.getByText('Nothing saved yet')).toBeVisible()
})

/** Opens the short video and saves it at 480p; returns its title */
async function saveShortVideo(page: Page) {
  await page.goto(`/watch/${content.shortVideo}`)
  const title = await pageTitle(page).innerText({ timeout: 60_000 })
  await page.getByRole('button', { name: 'Save to device' }).click()
  await page.getByRole('menuitem', { name: /^480p/ }).click()
  // The button becomes a link once the save is under way. No reload from here on: it would cut the save
  await expect(page.getByRole('main').getByRole('link', { name: /^(Preparing|Waiting|Saving|Finishing|On this device)/ })).toBeVisible()
  await goInApp(page, '/offline')
  return title
}

const saved = (page: Page) => page.getByRole('button', { name: /^Videos · 1/ })

async function playsSaved(page: Page, title: string) {
  await unfold(page, 'Videos')
  await page.getByRole('link', { name: `Play ${title}` }).click()
  await expect(page).toHaveURL(new RegExp(`/offline/video/${content.shortVideo}`))
  await expectPlaying(page, { video: true })
  await expectSound(page)
}

test('a saved video plays with no connection, and no copy stays on the server', tag, async ({ offlineApp, context }) => {
  // Saving and the offline reloads together can take more than the usual two minutes
  test.setTimeout(180_000)
  const { page } = offlineApp
  const before = (await usage(context.request)).usedBytes
  const title = await saveShortVideo(page)
  await expect(saved(page)).toBeVisible({ timeout: 110_000 })
  await expectNothingLeft(context.request, before)

  const offline = await offlineApp.goOffline()
  await expect(page.getByRole('status').filter({ hasText: "You're offline." })).toBeVisible()
  await playsSaved(page, title)
  const half = (await expectPlaying(page)).duration * 0.6
  await jumpTo(page, half)
  expect((await expectPlaying(page, { video: true })).time).toBeGreaterThan(half)
  expect(offline.answers(), 'answers from the server while offline').toEqual([])

  await page.goto('/offline')
  page.on('dialog', dialog => void dialog.accept())
  await page.getByRole('button', { name: `Remove ${title} from this device` }).click()
  // Removing takes a moment: reload only once it has left the screen
  await expect(saved(page)).toBeHidden()
  await page.reload()
  await expect(page.getByText('Nothing saved yet')).toBeVisible()
})

test('a broken connection does not lose a download', tag, async ({ offlineApp }) => {
  test.setTimeout(180_000)
  const { page, context } = offlineApp
  let pieces = 0
  // One slow piece after another, so there is something to cut
  await context.route('**/api/downloads/*/play*', async route => {
    pieces += 1
    if (pieces > 1) await new Promise(r => setTimeout(r, 3000))
    await route.continue().catch(() => {})
  })
  const title = await saveShortVideo(page)
  await expect.poll(() => pieces, { message: 'the second piece was never asked for', timeout: 90_000 }).toBeGreaterThan(1)
  await context.setOffline(true)
  await page.waitForTimeout(5000)
  await expect(saved(page)).toBeHidden()
  await context.setOffline(false)
  await expect(saved(page)).toBeVisible({ timeout: 90_000 })
  await playsSaved(page, title)
})

test('a download on the server shows the space, plays and is removed', tag, async ({ page }) => {
  const request = page.context().request
  const before = (await usage(request)).usedBytes
  type Link = { url: string; quality: string; codec?: string | null }
  const stream = await api<{ title: string; uploader: string; thumbnailUrl: string; videoStreams: Link[]; audioStreams: Link[] }>(
    request, 'GET', `/stream/${content.shortVideo}`)
  // Picture and sound come apart from YouTube: the server joins them into one file. Not forPhone: the
  // Downloads page leaves those copies out
  const video = stream.videoStreams.find(s => s.codec?.startsWith('avc1'))
  const audio = stream.audioStreams.find(s => s.codec?.startsWith('mp4a'))
  expect(video && audio, 'no H.264 picture and AAC sound to download').toBeTruthy()
  const { id } = await api<{ id: number }>(request, 'POST', '/downloads', {
    videoId: content.shortVideo, title: stream.title, uploader: stream.uploader, thumbnailUrl: stream.thumbnailUrl,
    streamUrl: video!.url, audioStreamUrl: audio!.url, quality: video!.quality,
  })
  await expect.poll(async () => (await api<{ status: string }>(request, 'GET', `/downloads/${id}`)).status,
    { message: 'the server did not finish', timeout: 90_000, intervals: [2000] }).toBe('COMPLETED')

  const { usedBytes, quotaBytes } = await usage(request)
  expect(usedBytes).toBeGreaterThan(before)
  expect(quotaBytes, 'the test profile needs a limit of at most 1 GB').not.toBeNull()
  expect(quotaBytes!).toBeLessThanOrEqual(GIGABYTE)
  await page.goto('/downloads')
  await expect(page.getByText(/ of (1(\.0+)? GB|1024(\.0+)? MB) used/)).toBeVisible()
  await page.getByRole('link', { name: `Play: ${stream.title}` }).click()
  await expectSound(page)
  await page.goto('/downloads')
  await page.getByRole('button', { name: `Remove download: ${stream.title}` }).click()
  await expect(page.getByText('No downloads yet')).toBeVisible()
  await expectNothingLeft(request, before)
})
