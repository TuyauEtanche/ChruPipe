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

test('a playing film is streamed, never buffered or cut off while paused', () => {
  const b = block('location ^~ /api/movies/file/')
  assert.match(b, /rewrite \^\/api\/\(\.\*\)\$ \/\$1 break;/)
  assert.match(b, /proxy_buffering off;/)
  assert.match(b, /send_timeout 900s;/)
})

test('the backend gives out the HLS link under /api (the page cannot reach /archive/...)', () => {
  const routes = readFileSync(join(root, 'backend/src/main/kotlin/com/chrupipe/features/archive/ArchiveRoutes.kt'), 'utf8')
  assert.match(routes, /val hlsUrl = "\/api\/archive\/hls\//)
})

test('the admin YouTube import accepts a large body on its own location, the global limit is untouched', () => {
  const header = 'location ~ ^/api/archive/[^/]+/youtube-import$'
  const b = block(header)
  assert.match(b, /client_max_body_size 50m;/)
  assert.match(b, /rewrite \^\/api\/\(\.\*\)\$ \/\$1 break;/)
  assert.match(b, /proxy_pass http:\/\/backend:8080;/)
  // the only client_max_body_size in the file is the one inside that block
  assert.equal(conf.match(/client_max_body_size/g).length, 1)
  assert.match('/api/archive/wubby/youtube-import', new RegExp(header.replace('location ~ ', '')))
})

// Issue #290: the backend trusts Tailscale's identity headers, so a location that forwards a
// visitor's own copy of them would let anyone sign in as anyone.
test('every proxied location passes on only the mapped Tailscale identity', () => {
  const code = conf.replace(/^\s*#.*$/gm, '')
  const locations = [...code.matchAll(/^ {4}location [^\n]*\{\n([\s\S]*?)\n {4}\}/gm)].map((m) => m[0])
  const proxied = locations.filter((b) => /\bproxy_pass\s/.test(b))
  assert.equal(proxied.length, code.match(/\bproxy_pass\s/g).length, 'a proxy_pass sits where this test cannot see it')
  for (const location of proxied) {
    assert.match(location, /proxy_set_header Tailscale-User-Login \$tailscale_login;/, location)
    assert.match(location, /proxy_set_header Tailscale-User-Name \$tailscale_name;/, location)
  }
  // The raw request headers appear only in the two maps, and only for the private entrance
  assert.deepEqual(code.match(/\$http_tailscale_\w+/g), ['$http_tailscale_user_login', '$http_tailscale_user_name'])
  assert.match(code, /map \$server_port \$tailscale_login \{\s*default "";\s*8081 \$http_tailscale_user_login;\s*\}/)
  assert.match(code, /map \$server_port \$tailscale_name \{\s*default "";\s*8081 \$http_tailscale_user_name;\s*\}/)
  assert.doesNotMatch(code, /underscores_in_headers/)
})

// Issue #328: the web server's log holds no address, query, referrer, browser or device
test('the access log has only time, method, area, status, bytes and duration', () => {
  const code = conf.replace(/^\s*#.*$/gm, '')
  const format = /log_format private '([^']*)';/.exec(code)
  assert.ok(format, 'no log_format of its own')
  assert.deepEqual(format[1].match(/\$\w+/g), ['$time_iso8601', '$request_method', '$log_area', '$status', '$log_bytes', '$request_time'])
  assert.equal(code.match(/log_format/g).length, 1)
  assert.deepEqual(code.match(/access_log [^;]*;/g), ['access_log /var/log/nginx/access.log private;'])
  assert.deepEqual(code.match(/error_log [^;]*;/g), ['error_log /var/log/nginx/error.log alert;'])
})

test('films are logged without a byte count', () => {
  const code = conf.replace(/^\s*#.*$/gm, '')
  assert.match(code, /map \$log_area \$log_bytes \{\s*default \$body_bytes_sent;\s*movies "-";\s*\}/)
})

test('the logged area is a name from a fixed list, read before any rewrite', () => {
  const code = conf.replace(/^\s*#.*$/gm, '')
  assert.match(code, /\n {4}set \$log_area \$log_area_of_uri;/)
  const map = block('map $uri $log_area_of_uri')
  const list = /\(\?<api_area>([^)]+)\)\(\/\|\$\) \$api_area;/.exec(map)
  assert.ok(list, 'no fixed list of route names')
  assert.match(list[1], /^[a-z.\\|-]+$/, 'only literal names')
  const names = list[1].split('|')
  // every route name the backend has at its top level is on the list, so the log stays useful
  for (const name of ['search', 'stream', 'proxy', 'movies', 'podcasts', 'music', 'auth']) assert.ok(names.includes(name), name)
  assert.match(map, /default page;/)
  assert.match(map, /~\^\/api\(\/\|\$\) other;/)
})
