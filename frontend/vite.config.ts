import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { readFileSync } from 'node:fs'

// App version (from package.json) and the git commit it was built from (passed
// in by docker-compose / the auto-update script), shown under Settings in the menu
const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }

export default defineConfig({
  plugins: [react()],
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __GIT_SHA__: JSON.stringify((process.env.GIT_SHA ?? '').slice(0, 7)),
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
