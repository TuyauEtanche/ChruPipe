/**
 * Screenshots of the main screens. Saved to shots/<project>/<name>.png;
 * the workflow publishes them to the "screenshots" branch.
 */
import { test, expect, type Page } from '@playwright/test'
import { mockApi } from './mockApi'

async function shot(page: Page, name: string) {
  // Let images and fonts settle
  await page.waitForLoadState('networkidle').catch(() => {})
  await page.waitForTimeout(400)
  await page.screenshot({ path: `shots/${test.info().project.name}/${name}.png` })
}

const isPhone = () => test.info().project.name === 'iphone'

async function openMenu(page: Page) {
  if (isPhone()) await page.getByRole('button', { name: 'Toggle sidebar' }).click()
  await page.waitForTimeout(350) // drawer animation
}

test('sign-in screen', async ({ page }) => {
  await mockApi(page, { signedIn: false })
  await page.goto('/')
  await shot(page, '01-sign-in')
})

test('main tabs', async ({ page }) => {
  await mockApi(page)
  for (const [path, name] of [
    ['/', '02-home'], ['/popular', '03-popular'], ['/feed', '04-subscriptions'],
    ['/subscriptions', '05-channels'], ['/history', '06-history'], ['/settings', '07-settings'],
  ] as const) {
    await page.goto(path)
    await shot(page, name)
  }
})

test('menu and version check', async ({ page }) => {
  await mockApi(page)
  await page.goto('/')
  await openMenu(page)
  await shot(page, '08-menu')

  const version = page.locator('aside:visible').getByRole('button', { name: /^v\d/ })
  await version.click()
  await expect(page.locator('aside:visible').getByText('Up to date')).toBeVisible()
  await shot(page, '09-menu-up-to-date')
  await expect(version).toBeDisabled() // 15-second cooldown
})

test('update banner', async ({ page }) => {
  await mockApi(page, { deployedBuild: 'fffffff' })
  await page.goto('/')
  await expect(page.getByText('ChruPipe v9.9.9 is available')).toBeVisible()
  await shot(page, '10-update-banner')
})
