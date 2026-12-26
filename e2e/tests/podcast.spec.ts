import type { Page } from '@playwright/test'
import { content } from '../content'
import { test, expect, api } from '../lib/fixtures'
import { expectPlaying, expectSound, media } from '../lib/media'

/** The first episode's Play button on a show's page */
async function playFirstEpisode(page: Page, show: number) {
  await page.goto(`/music/podcast/${show}`)
  await page.locator('main').getByRole('button', { name: /^Play / }).first().click({ timeout: 60_000 })
}

test('an episode resumes where it was left (#223)', async ({ page, context, newDevice }) => {
  const follow = await api<{ show: { id: number } }>(context.request, 'POST', '/podcasts/subscriptions', { url: content.podcastUrl, override: true })
  await playFirstEpisode(page, follow.show.id)
  const started = await expectPlaying(page)
  const middle = Math.floor(started.duration / 2)
  await page.evaluate(to => {
    const all = [...(window as unknown as { __media: Set<HTMLMediaElement> }).__media]
    all.filter(m => !m.paused && m.duration > 30)[0].currentTime = to
  }, middle)
  await expectPlaying(page)
  // Saved means the server has it, not that the player is there
  await expect.poll(async () => {
    const { items } = await api<{ items: { position: number }[] }>(context.request, 'GET', '/podcasts/progress')
    return Math.max(0, ...items.map(i => i.position))
  }, { timeout: 60_000, intervals: [2000] }).toBeGreaterThanOrEqual(middle)

  const second = await newDevice()
  await playFirstEpisode(second, follow.show.id)
  // The middle of an episode is far past the first megabyte (#242)
  await expectSound(second)
  const resumed = (await media(second))!.time
  expect(resumed, 'did not start near the saved place').toBeGreaterThan(middle - 10)
  expect(resumed).toBeLessThan(middle + 60)
})
