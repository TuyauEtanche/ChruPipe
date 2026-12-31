/*
 * StaveCast's service worker: keeps a copy of the app itself (the page, its
 * scripts and styles, the icons) so the app opens with no connection, and
 * what's saved on the phone can be played. Nothing else is cached: /api/
 * requests, videos and songs always go to the network as before.
 *
 * The page is fetched from the network first, so a new version shows up as
 * soon as it's deployed; the saved copy is only used when the network fails
 * or is very slow.
 *
 * Service workers only run on secure (https) addresses, so this does nothing
 * on http://192.168.x.x.
 */

const SHELL = 'chrupipe-shell-v1'
const PAGE = '/index.html'
const STATIC = ['/manifest.webmanifest', '/icon.svg', '/favicon.svg', '/apple-touch-icon.png', '/icon-192.png', '/favicon.ico']
/** Use the saved page if the network takes longer than this */
const NETWORK_TIMEOUT_MS = 4000

/** The built files a page loads: /assets/index-abc123.js and the like */
function shellAssets(html) {
  const found = new Set()
  for (const match of html.matchAll(/(?:src|href)="(\/assets\/[^"?#]+)"/g)) found.add(match[1])
  return [...found]
}

/** Saves this version of the page and everything it loads; drops older files */
async function saveShell(response) {
  const html = await response.clone().text()
  const assets = shellAssets(html)
  const cache = await caches.open(SHELL)
  await Promise.all(assets.map(async url => {
    if (!(await cache.match(url, { ignoreVary: true }))) await cache.add(url)
  }))
  await cache.put(PAGE, response)
  // Files of earlier versions aren't needed any more
  const keep = new Set([...assets, PAGE, ...STATIC].map(path => new URL(path, self.location.origin).href))
  for (const request of await cache.keys()) {
    if (!keep.has(request.url)) await cache.delete(request)
  }
}

async function refreshShell() {
  const response = await fetch(PAGE, { cache: 'no-store' })
  if (response.ok) await saveShell(response)
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL)
    // 'reload' skips the browser's own copy, which may still hold an old icon
    await Promise.all(STATIC.map(url => cache.add(new Request(url, { cache: 'reload' })).catch(() => {})))
    await refreshShell().catch(() => {})
    await self.skipWaiting()
  })())
})

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name !== SHELL) await caches.delete(name)
    }
    await self.clients.claim()
  })())
})

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms)
    promise.then(
      value => { clearTimeout(timer); resolve(value) },
      error => { clearTimeout(timer); reject(error) },
    )
  })
}

async function openPage(event) {
  const network = fetch(event.request)
  try {
    const response = await withTimeout(network, NETWORK_TIMEOUT_MS)
    if (response.ok && (response.headers.get('content-type') || '').includes('text/html')) {
      event.waitUntil(saveShell(response.clone()).catch(() => {}))
    }
    return response
  } catch {
    const saved = await caches.match(PAGE, { ignoreVary: true })
    if (saved) {
      // Still save the fresh page if it arrives late
      event.waitUntil(network.then(r => (r.ok ? saveShell(r) : null)).catch(() => {}))
      return saved
    }
    return network
  }
}

async function fromCacheFirst(request) {
  // ignoreVary: scripts are requested with an Origin header the saved copy lacks
  const saved = await caches.match(request, { ignoreVary: true })
  if (saved) return saved
  const response = await fetch(request)
  if (response.ok) {
    const cache = await caches.open(SHELL)
    await cache.put(request, response.clone())
  }
  return response
}

self.addEventListener('fetch', event => {
  const request = event.request
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  // The server's data, media and the version check always go to the network
  if (url.pathname.startsWith('/api/') || url.pathname === '/version.json' || url.pathname === '/sw.js') return

  if (request.mode === 'navigate') {
    event.respondWith(openPage(event))
    return
  }
  if (url.pathname.startsWith('/assets/') || STATIC.includes(url.pathname)) {
    event.respondWith(fromCacheFirst(request))
  }
})

// For the unit tests (sw.test.ts), which run this file outside a browser
if (typeof self.__swTest === 'object') self.__swTest.shellAssets = shellAssets
