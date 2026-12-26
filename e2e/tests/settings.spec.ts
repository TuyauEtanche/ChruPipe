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
  // How bright the page is, 0 to 255. The colour fades from one to the other, so wait for the end of it
  const brightness = () => page.evaluate(() => {
    const [r, g, b] = getComputedStyle(document.body).backgroundColor.match(/\d+/g)!.map(Number)
    return (r + g + b) / 3
  })
  const toLight = page.getByRole('button', { name: /Light mode/ })
  await expect(toLight).toBeVisible()
  await expect.poll(brightness, { message: 'the page does not start dark' }).toBeLessThan(60)
  await toLight.click()
  await expect(page.getByRole('button', { name: /Dark mode/ })).toBeVisible()
  await expect.poll(brightness, { message: 'the page did not turn light' }).toBeGreaterThan(200)
  await page.reload()
  await expect(page.getByRole('button', { name: /Dark mode/ })).toBeVisible()
  await expect.poll(brightness, { message: 'light did not survive the reload' }).toBeGreaterThan(200)
})
