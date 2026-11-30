import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { readFileSync } from 'node:fs'

// App version (from package.json) and the git commit it was built from (passed
// in by docker-compose / the auto-update script), shown under Settings in the menu
const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }
const gitSha = (process.env.GIT_SHA ?? '').slice(0, 7)
// "dev" for the development copy (shows a DEV badge and tab title), empty for production
const appEnv = (process.env.APP_ENV ?? '').trim().toLowerCase() === 'dev' ? 'dev' : ''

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

export default defineConfig({
  plugins: [react(), versionFile()],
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
