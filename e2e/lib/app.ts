/** What a person does in the app, in one place, so a renamed button is fixed once */
import { expect, type Locator, type Page } from '@playwright/test'
import { content } from '../content'
import { api } from './fixtures'
import { expectPlaying } from './media'

export async function openVideo(page: Page, id: string) {
  await page.goto(`/watch/${id}`)
  return expectPlaying(page)
}

export const audioOnlyButton = (page: Page) => page.getByRole('button', { name: 'Background audio only' })

/** Moves whatever is playing to this second */
export async function jumpTo(page: Page, seconds: number) {
  await page.evaluate(to => {
    const playing = (window as unknown as { __playing: () => HTMLMediaElement | undefined }).__playing()
    playing!.currentTime = to < 0 ? playing!.duration + to : to
  }, seconds)
}

/** The video player's controls hide while it plays: a tap on the picture brings them back */
async function showControls(page: Page) {
  const pause = page.getByRole('button', { name: 'Pause', exact: true })
  await expect(async () => {
    try {
      await pause.click({ trial: true, timeout: 1000 })
    } catch (error) {
      const box = (await page.locator('video').boundingBox())!
      await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 3)
      throw error
    }
  }).toPass({ timeout: 20_000 })
}

export async function pauseVideo(page: Page) {
  await showControls(page)
  await page.getByRole('button', { name: 'Pause', exact: true }).click()
}

export async function resumeVideo(page: Page) {
  await page.getByRole('button', { name: 'Play', exact: true }).first().click()
}

export const nowPlaying = (page: Page) => page.getByRole('button', { name: /^Now playing: / })

/** The first suggested video under a watch page: its title and its ⋮ */
export async function firstSuggestion(page: Page) {
  const menu = page.getByRole('button', { name: /^More for / }).first()
  const title = (await menu.getAttribute('aria-label'))!.replace(/^More for /, '')
  return { title, menu }
}

type Related = { id: string; title: string; uploader: string; thumbnailUrl: string }

/**
 * The first suggestion, once it is one that plays. A test that moves on to it can't use a video YouTube no longer
 * offers, so such a suggestion is hidden (as a person would; reset() shows it again). Any other refusal is left to
 * the test, which then fails on it.
 */
export async function playableSuggestion(page: Page) {
  const request = page.context().request
  for (let tries = 0; ; tries++) {
    const suggestion = await firstSuggestion(page)
    const { relatedVideos } = await api<{ relatedVideos: Related[] }>(request, 'GET', `/stream/${content.video}`)
    const video = relatedVideos.find(v => v.title === suggestion.title)
    if (!video || tries === 3) return suggestion
    const answer = await request.get(`/api/stream/${video.id}`, { timeout: 120_000 })
    if (answer.ok() || !/Failed to extract stream.*\b(not available|unavailable)\b/is.test(await answer.text())) return suggestion
    const { id: videoId, title, uploader, thumbnailUrl } = video
    await api(request, 'POST', '/videos/hidden', { videoId, title, uploader, thumbnailUrl })
    await openVideo(page, content.video)
  }
}

/** Opens a ⋮ menu and picks an entry */
export async function choose(page: Page, menu: Locator, entry: string) {
  await menu.click()
  await page.getByRole('dialog').getByRole('button', { name: entry, exact: true }).click()
}

/** The video ends now */
export const toTheEnd = (page: Page) => jumpTo(page, -3)

export const pageTitle = (page: Page) => page.getByRole('heading', { level: 1 })

const song = (page: Page, label: string | null) => (label ?? '').replace(/^Now playing: (.*) by .*$/, '$1')

/** The title of the song or episode in the mini player */
export const songPlaying = async (page: Page) => song(page, await nowPlaying(page).getAttribute('aria-label'))

export async function openPlayer(page: Page) {
  await nowPlaying(page).click()
  return page.getByRole('dialog', { name: 'Now playing' })
}

/** The Videos | Music switch at the top */
export const side = (page: Page, name: 'Videos' | 'Music') => page.getByRole('button', { name, exact: true }).click()

/** A music playlist of the test profile holding the first songs of content.ts */
export async function makeSongList(page: Page, count: number) {
  const tracks = content.songs.slice(0, count).map(s => ({ ...s, artistUrl: '', thumbnailUrl: '' }))
  const { id } = await api<{ id: number }>(page.context().request, 'POST', '/music/playlists', { name: 'e2e', tracks })
  return id
}

export async function playSongList(page: Page, count: number) {
  await page.goto(`/music/playlist/${await makeSongList(page, count)}`)
  await page.getByRole('main').getByRole('button', { name: 'Play', exact: true }).click()
  await expectPlaying(page)
}
