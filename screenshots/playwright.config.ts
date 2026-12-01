import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: '.',
  testMatch: 'shots.spec.ts',
  outputDir: 'test-results',
  reporter: [['list']],
  timeout: 60_000,
  use: {
    baseURL: 'http://localhost:4173',
    colorScheme: 'dark',
    // The app's service worker (offline copy) would hide requests from the mock API
    serviceWorkers: 'block',
  },
  projects: [
    // iPhone uses Safari's engine (WebKit) for every browser
    { name: 'iphone', use: { ...devices['iPhone 15'], browserName: 'webkit' } },
    { name: 'desktop', use: { browserName: 'chromium', viewport: { width: 1366, height: 820 } } },
  ],
  webServer: {
    // Serves the already-built frontend/dist
    command: 'pnpm --dir ../frontend exec vite preview --port 4173 --strictPort',
    url: 'http://localhost:4173',
    reuseExistingServer: false,
    timeout: 60_000,
  },
})
