/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { readFileSync, writeFileSync, existsSync, cpSync, rmSync } from 'node:fs'

// App version (from package.json) and the git commit it was built from (passed
// in by docker-compose / the auto-update script), shown under Settings in the menu
const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }
const gitSha = (process.env.GIT_SHA ?? '').slice(0, 7)
// "dev" for the development copy (shows a DEV badge and tab title), empty for production
const appEnv = (process.env.APP_ENV ?? '').trim().toLowerCase() === 'dev' ? 'dev' : ''

/** The iPhone test pages' media (public/dev-tests/) only belongs in the dev copy */
function devTestFiles(): Plugin {
  return {
    name: 'chrupipe-dev-test-files',
    apply: 'build',
    closeBundle() {
      if (appEnv !== 'dev') rmSync('dist/dev-tests', { recursive: true, force: true })
    },
  }
}

/** Writes dist/version.json, which open copies of the app check to spot a new deploy */
function versionFile(): Plugin {
  return {
    name: 'chrupipe-version-file',
    apply: 'build',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'version.json',
        source: JSON.stringify({ version: pkg.version, build: gitSha }) + '\n',
      })
    },
  }
}

/**
 * The dev copy installs on a phone's home screen as "StaveCast Dev", so it
 * can't be mixed up with production there (or on the lock screen). It also
 * gets its own icons (dev-icons/ replaces the files copied from public/), and
 * an id: without one, tapping the lock screen's player on an iPhone can open
 * another web app (#295, https://bugs.webkit.org/show_bug.cgi?id=267810). It
 * has to be a bare name; the same id written as a path didn't help there.
 */
function devAppName(): Plugin {
  return {
    name: 'chrupipe-dev-app-name',
    apply: 'build',
    transformIndexHtml(html) {
      return appEnv === 'dev'
        ? html
          .replace('name="apple-mobile-web-app-title" content="StaveCast"', 'name="apple-mobile-web-app-title" content="StaveCast Dev"')
          // The service worker keeps the first manifest it saw; under another address the one with the id gets through
          .replace('href="/manifest.webmanifest"', 'href="/manifest.webmanifest?v=2"')
        : html
    },
    closeBundle() {
      const file = 'dist/manifest.webmanifest'
      if (appEnv !== 'dev' || !existsSync(file)) return
      cpSync('dev-icons', 'dist', { recursive: true })
      const manifest = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
      const dev = JSON.parse(readFileSync('dev-manifest.json', 'utf8')) as Record<string, unknown>
      writeFileSync(file, JSON.stringify({ ...manifest, ...dev }, null, 2) + '\n')
    },
  }
}

export default defineConfig({
  // Tests read index.css as text (pageScroll.test.ts); vitest blanks CSS otherwise
  test: { css: { include: [/index\.css/] } },
  plugins: [react(), versionFile(), devAppName(), devTestFiles()],
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __GIT_SHA__: JSON.stringify(gitSha),
    __APP_ENV__: JSON.stringify(appEnv),
  },
  server: {
    port: 5173,
    proxy: {
      // Proxy all /api calls to the Ktor backend
      '/api': {
        target: 'http://localhost:8080',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, '')
      }
    }
  }
})
