import { describe, expect, it } from 'vitest'
import code from '../../public/sw.js?raw'

/** Loads public/sw.js with a stand-in for the browser's service worker scope */
function loadServiceWorker() {
  const listeners: Record<string, unknown> = {}
  const self = {
    __swTest: {} as { shellAssets?: (html: string) => string[] },
    location: { origin: 'https://chrupipe.example' },
    addEventListener: (type: string, listener: unknown) => { listeners[type] = listener },
  }
  new Function('self', code)(self)
  return { listeners, shellAssets: self.__swTest.shellAssets! }
}

describe('the offline copy of the app', () => {
  it('handles installing, updating and page loads', () => {
    const { listeners } = loadServiceWorker()
    expect(Object.keys(listeners).sort()).toEqual(['activate', 'fetch', 'install'])
  })

  it("finds the built files the page loads, and nothing else", () => {
    const { shellAssets } = loadServiceWorker()
    const html = `<!DOCTYPE html><html><head>
      <link rel="icon" href="/icon.svg" />
      <script type="module" crossorigin src="/assets/index-Bx1.js"></script>
      <link rel="stylesheet" crossorigin href="/assets/index-Cq2.css">
      <link rel="modulepreload" href="/assets/vendor-D3.js">
      <script src="/assets/index-Bx1.js"></script>
      <a href="https://example.com/assets/x.js">x</a>
    </head></html>`
    expect(shellAssets(html)).toEqual(['/assets/index-Bx1.js', '/assets/index-Cq2.css', '/assets/vendor-D3.js'])
  })

  it('never handles the API, the version check or media', () => {
    const { listeners } = loadServiceWorker()
    const onFetch = listeners.fetch as (event: unknown) => void
    for (const path of ['/api/proxy?url=x', '/api/auth/status', '/version.json', '/sw.js']) {
      let answered = false
      onFetch({
        request: { method: 'GET', url: `https://chrupipe.example${path}`, mode: 'cors' },
        respondWith: () => { answered = true },
      })
      expect(answered, path).toBe(false)
    }
    // Nor anything that changes data, nor other sites
    let answered = false
    onFetch({ request: { method: 'POST', url: 'https://chrupipe.example/', mode: 'navigate' }, respondWith: () => { answered = true } })
    onFetch({ request: { method: 'GET', url: 'https://i.ytimg.com/vi/x.jpg', mode: 'no-cors' }, respondWith: () => { answered = true } })
    expect(answered).toBe(false)
  })
})
