/** What a person does in the app, in one place, so a renamed button is fixed once */
import { expect, type Page } from '@playwright/test'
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
