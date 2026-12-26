/** Settings: kept on the device, followed by the profile, and light or dark */
import { test, expect } from '../lib/fixtures'

const tag = { tag: '@full' }

test('a setting of the device survives a reload', tag, async ({ page }) => {
  await page.goto('/settings/content')
  const shorts = page.getByRole('switch', { name: 'Hide YouTube Shorts' })
  const before = await shorts.getAttribute('aria-checked')
  const after = before === 'true' ? 'false' : 'true'
  await shorts.click()
  await expect(shorts).toHaveAttribute('aria-checked', after)
  await page.reload()
  await expect(shorts).toHaveAttribute('aria-checked', after)
})

test("a setting of the profile shows on a second device, and a hidden side leaves the top", tag, async ({ page, newDevice }) => {
  const second = await newDevice()
  const archive = (device: typeof page) => device.getByRole('button', { name: 'Archive', exact: true })
  await second.goto('/')
  await expect(second.getByRole('button', { name: 'Music', exact: true })).toBeVisible()
  await expect(archive(second)).toBeHidden()

  await page.goto('/settings/content')
  const toggle = page.getByRole('switch', { name: 'Archive' })
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-checked', 'true')
  await expect(archive(page)).toBeVisible()
  await second.reload()
  await expect(archive(second)).toBeVisible()

  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-checked', 'false')
  await expect(archive(page)).toBeHidden()
  await second.reload()
  await expect(second.getByRole('button', { name: 'Music', exact: true })).toBeVisible()
  await expect(archive(second)).toBeHidden()
})

test('light and dark change the page and survive a reload', tag, async ({ page }) => {
  await page.goto('/settings/appearance')
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor)
  const toLight = page.getByRole('button', { name: /Light mode/ })
  await expect(toLight).toBeVisible()
  const dark = await background()
  await toLight.click()
  await expect(page.getByRole('button', { name: /Dark mode/ })).toBeVisible()
  await expect.poll(background, { message: 'the background did not change' }).not.toBe(dark)
  const light = await background()
  await page.reload()
  await expect(page.getByRole('button', { name: /Dark mode/ })).toBeVisible()
  await expect.poll(background).toBe(light)
})
