import { defineConfig, devices } from '@playwright/test'

const results = process.env.E2E_RESULTS ?? 'results'
// The short run (after each update) leaves out the tests tagged @full; the nightly run has all
const full = process.env.E2E_SET === 'full'

export default defineConfig({
  testDir: 'tests',
  workers: 1,
  retries: 1,
  timeout: 120_000,
  grepInvert: full ? undefined : /@full/,
  // Ends before the runner's limit (20 minutes, 30 for the full run), so there is still a report to read
  globalTimeout: (full ? 28 : 18) * 60_000,
  expect: { timeout: 20_000 },
  outputDir: `${results}/artifacts`,
  reporter: [['list'], ['json', { outputFile: `${results}/report.json` }]],
  use: {
    serviceWorkers: 'block',
    actionTimeout: 20_000,
    navigationTimeout: 30_000,
    trace: 'off',
    video: 'off',
    // Taken by lib/fixtures.ts, which never pictures a sign-in page
    screenshot: 'off',
  },
  projects: [
    // Linux WebKit can't play Dev's video, so it only looks at pages
    { name: 'pages', testMatch: 'pages.spec.ts', use: { ...devices['iPhone 15'] } },
    {
      name: 'playback',
      testIgnore: 'pages.spec.ts',
      // Tests open videos by address, without a tap: never depend on Chromium's default autoplay rule
      use: { ...devices['iPhone 15'], browserName: 'chromium', launchOptions: { args: ['--autoplay-policy=no-user-gesture-required'] } },
    },
  ],
})
