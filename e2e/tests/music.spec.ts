import type { Page } from '@playwright/test'
import { content } from '../content'
import { test, expect, api } from '../lib/fixtures'
import { jumpTo, nowPlaying } from '../lib/app'
import { expectPlaying, expectSound } from '../lib/media'

/** Next five times quickly ends on one song that plays and stays (#227); returns its label */
async function fiveNexts(page: Page): Promise<string> {
  await expectPlaying(page)
  // On a phone, Next is only in the full player, not in the mini bar
  await nowPlaying(page).click()
  const player = page.getByRole('dialog', { name: 'Now playing' })
  const next = player.getByRole('button', { name: 'Next song' })
  for (let i = 0; i < 5; i++) await next.click()
  await player.getByRole('button', { name: 'Close the player' }).click()
  await expectPlaying(page)
  const song = await nowPlaying(page).getAttribute('aria-label')
  await page.waitForTimeout(10_000)
  expect(await nowPlaying(page).getAttribute('aria-label'), 'the list kept running on').toBe(song)
  await expectPlaying(page)
  return song!
}

test('Play all and Shuffle survive five quick Nexts', async ({ page, context }) => {
  const tracks = content.songs.map(s => ({ ...s, artistUrl: '', thumbnailUrl: '' }))
  const { id } = await api<{ id: number }>(context.request, 'POST', '/music/playlists', { name: 'e2e', tracks })
  await page.goto(`/music/playlist/${id}`)
  const header = page.locator('main')
  await header.getByRole('button', { name: 'Play', exact: true }).click()
  // Five Nexts from the first of six songs end on the sixth
  expect(await fiveNexts(page)).toContain(`Now playing: ${content.songs[5].title} by `)
  await expectSound(page)
  await header.getByRole('button', { name: 'Shuffle', exact: true }).first().click()
  await expectPlaying(page)
  const first = await nowPlaying(page).getAttribute('aria-label')
  expect(await fiveNexts(page), 'Next did not change the song').not.toBe(first)
  // Past the first megabyte, where YouTube has refused some links (#242)
  await jumpTo(page, 125)
  await expectSound(page)
})
