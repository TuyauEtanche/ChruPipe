// The frontend's nginx only forwards /api/* to the backend; anything else is the SPA (index.html, 200).
// The archive HLS link is loaded by the page's <video> element directly, so it must live under /api and have its own rule.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const conf = readFileSync(join(root, 'frontend', 'nginx.conf'), 'utf8').replace(/\r\n/g, '\n')

function block(header) {
  const start = conf.indexOf(header)
  assert.notEqual(start, -1, `nginx.conf has no "${header}"`)
  const open = conf.indexOf('{', start)
  let depth = 0
  for (let i = open; i < conf.length; i++) {
    if (conf[i] === '{') depth++
    if (conf[i] === '}' && --depth === 0) return conf.slice(open + 1, i)
  }
  throw new Error('unbalanced braces')
}

test('archive HLS playlists and segments reach the backend with the /api prefix stripped', () => {
  const b = block('location ^~ /api/archive/hls/')
  assert.match(b, /rewrite \^\/api\/\(\.\*\)\$ \/\$1 break;/)
  assert.match(b, /proxy_pass http:\/\/backend:8080;/)
  assert.match(b, /proxy_buffering off;/)
  assert.match(b, /gzip off;/)
  const timeout = Number(/proxy_read_timeout (\d+)s;/.exec(b)?.[1])
  assert.ok(timeout >= 120, `read timeout ${timeout}s is shorter than a cold segment can take`)
})

test('the backend gives out the HLS link under /api (the page cannot reach /archive/...)', () => {
  const routes = readFileSync(join(root, 'backend/src/main/kotlin/com/chrupipe/routes/ArchiveRoutes.kt'), 'utf8')
  assert.match(routes, /val hlsUrl = "\/api\/archive\/hls\//)
})
