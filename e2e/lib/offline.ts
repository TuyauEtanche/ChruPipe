/**
 * The app as it can open with no connection. A browser gives a service worker only to a secure address, and
 * Dev's local one is plain http, so these tests reach it through a relay on 127.0.0.1, which counts as secure
 * (Dev's origin rules allow that address and refuse a "localhost" one).
 */
import { connect, createServer, type Socket } from 'node:net'
import type { AddressInfo } from 'node:net'
import type { BrowserContext, Page } from '@playwright/test'
import { test as base, noteFailure, session, watch } from './fixtures'

/** Pipes each connection to Dev, and to nowhere else */
async function relayToDev() {
  const dev = new URL(session.url)
  const open = new Set<Socket>()
  const server = createServer(client => {
    const upstream = connect(Number(dev.port || 80), dev.hostname)
    for (const socket of [client, upstream]) {
      open.add(socket)
      socket.on('close', () => open.delete(socket))
      socket.on('error', () => { client.destroy(); upstream.destroy() })
    }
    client.pipe(upstream).pipe(client)
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => {
      for (const socket of open) socket.destroy()
      return new Promise<void>(resolve => server.close(() => resolve()))
    },
  }
}

export interface OfflineApp {
  page: Page
  context: BrowserContext
  url: string
  /** Cuts the connection, reloads, and counts the answers from /api/ from then on */
  goOffline(): Promise<{ answers: () => string[] }>
}

export const test = base.extend<{ offlineApp: OfflineApp }>({
  offlineApp: async ({ browser, contextOptions, seen }, use, testInfo) => {
    const relay = await relayToDev()
    const context = await browser.newContext({ ...contextOptions, baseURL: relay.url, serviceWorkers: 'allow' })
    // For the app at the relay, and for the test's own API calls, which go to Dev
    await context.addCookies([...session.cookies, ...session.cookies.map(c => ({ ...c, url: relay.url }))])
    await watch(context, seen, relay.url)
    const page = await context.newPage()
    await page.goto('/')
    // The app opens offline only once its service worker has taken the page
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined))
    await page.reload()
    await use({
      page,
      context,
      url: relay.url,
      async goOffline() {
        const answers: string[] = []
        await context.setOffline(true)
        context.on('response', response => {
          const { pathname } = new URL(response.url())
          // With the network cut only the browser's own cache can answer, and it keeps SponsorBlock's segments
          if (pathname.startsWith('/api/') && !pathname.startsWith('/api/skipSegments')) answers.push(pathname)
        })
        await page.reload()
        return { answers: () => answers }
      },
    })
    await noteFailure(page, testInfo)
    await context.close()
    await relay.close()
  },
})

export { expect } from './fixtures'
