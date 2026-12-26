/** What every test gets: the runner's session, a clean test profile and the watch on Dev's answers */
import { readFileSync } from 'node:fs'
import { test as base, expect, type APIRequestContext, type BrowserContext, type Page, type TestInfo } from '@playwright/test'

export interface Session {
  url: string
  cookies: { name: string; value: string; url: string }[]
}

export const session: Session = JSON.parse(readFileSync(process.env.E2E_SESSION ?? 'session.json', 'utf8')) as Session

const CSRF = { 'X-Requested-With': 'ChruPipe' }

/** The refusal when Dev's own answer says YouTube refused or timed out, else null */
export function youtubeRefusal(status: number, body: { error?: string; message?: string }): string | null {
  const error = body.error ?? ''
  if (status === 503 && (error === 'youtube_cooling_down' || error === 'lookup_busy')) return body.message ?? error
  if (status === 502 && /^(YouTube could not be reached|YouTube Music search failed|Couldn't load this (album|artist)|Couldn't start a radio|Suggestions are unavailable|Could not load more popular|Podcast search failed|Couldn't look up that link)/.test(error)) return error
  const message = body.message ?? ''
  if (status === 400 && message.startsWith('Failed to extract stream') &&
    /timed out|timeout|\b429\b|\b403\b|not a bot|confirm you|needs to be reloaded/i.test(message)) return message.slice(0, 200)
  return null
}

export interface Watch {
  youtube: string[]
  pageErrors: string[]
  serverErrors: string[]
}

/**
 * Around the one assertion an open issue breaks. When it fails, the test ends as "known failure"
 * (never counted as passed) and returns false. When it holds, the result says to remove the mark.
 */
export async function knownFailure(testInfo: TestInfo, issue: number, assertion: () => Promise<void>): Promise<boolean> {
  try {
    await assertion()
  } catch {
    testInfo.annotations.push({ type: 'known failure', description: `#${issue}` })
    return false
  }
  testInfo.annotations.push({ type: 'stale mark', description: `#${issue} seems fixed: remove its mark from this test` })
  return true
}

/** Records, on every page of a context, what Dev answered and what the app threw */
async function watch(context: BrowserContext, seen: Watch) {
  context.on('page', page => page.on('pageerror', e => seen.pageErrors.push(e.message)))
  context.on('response', async response => {
    const url = new URL(response.url())
    if (url.origin !== new URL(session.url).origin || !url.pathname.startsWith('/api/')) return
    const status = response.status()
    if (status < 400) return
    const body = await response.json().catch(() => ({})) as { error?: string; message?: string }
    const refusal = youtubeRefusal(status, body)
    if (refusal) seen.youtube.push(refusal)
    else if (status >= 500) seen.serverErrors.push(`${status} ${url.pathname}`)
  })
  // Keeps hold of the media elements, the music player's own (never in the page) included
  await context.addInitScript(() => {
    const all = new Set<HTMLMediaElement>()
    ;(window as unknown as { __media: Set<HTMLMediaElement> }).__media = all
    // What is playing: the longest one not paused, so the silent unlocking clip never counts
    ;(window as unknown as { __playing: () => HTMLMediaElement | undefined }).__playing = () =>
      [...all, ...document.querySelectorAll('video')]
        .filter(m => !m.paused && m.duration > 30)
        .sort((a, b) => b.duration - a.duration)[0]
    const play = HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
      all.add(this)
      return play.call(this)
    }
  })
}

export async function api<T = unknown>(request: APIRequestContext, method: string, path: string, data?: unknown): Promise<T> {
  const response = await request.fetch(`${session.url}/api${path}`, { method, headers: CSRF, data })
  if (!response.ok()) throw new Error(`${method} /api${path.split('?')[0]} answered ${response.status()}`)
  return await response.json().catch(() => null) as T
}

/** Removes what a run leaves in the test profile, also after one that was cut off */
export async function reset(request: APIRequestContext) {
  await api(request, 'DELETE', '/history')
  await api(request, 'DELETE', '/queue')
  await api(request, 'POST', '/podcasts/progress/clear', {})
  await api(request, 'POST', '/podcasts/history/clear', {})
  for (const list of await api<{ id: number; name: string }[]>(request, 'GET', '/music/playlists')) {
    if (list.name === 'e2e') await api(request, 'DELETE', `/music/playlists/${list.id}`)
  }
  const follows = await api<{ subscriptions: { show: { id: number } }[] }>(request, 'GET', '/podcasts/subscriptions')
  for (const follow of follows.subscriptions) await api(request, 'DELETE', `/podcasts/subscriptions/${follow.show.id}`)
}

export const test = base.extend<{ seen: Watch; newDevice: () => Promise<Page>; clean: void }>({
  seen: async ({}, use, testInfo) => {
    const seen: Watch = { youtube: [], pageErrors: [], serverErrors: [] }
    await use(seen)
    // Decided from Dev's answers only; another server error in the same test stays a failure
    if (seen.youtube.length && !seen.serverErrors.length && !seen.pageErrors.length) {
      testInfo.annotations.push({ type: 'youtube', description: seen.youtube[0] })
    }
  },
  context: async ({ context, seen }, use) => {
    await context.addCookies(session.cookies)
    await watch(context, seen)
    await use(context)
  },
  /** A second browser signed in to the same profile */
  newDevice: async ({ browser, contextOptions, seen }, use) => {
    const opened: BrowserContext[] = []
    await use(async () => {
      const context = await browser.newContext({ ...contextOptions, baseURL: session.url, serviceWorkers: 'block' })
      opened.push(context)
      await context.addCookies(session.cookies)
      await watch(context, seen)
      return context.newPage()
    })
    for (const context of opened) await context.close()
  },
  baseURL: async ({}, use) => use(session.url),
  page: async ({ page }, use, testInfo) => {
    await use(page)
    if (testInfo.status === testInfo.expectedStatus) return
    if (await page.locator('input[type="password"]').count().catch(() => 1)) return
    const path = testInfo.outputPath('failure.png')
    await page.screenshot({ path }).then(
      () => testInfo.attachments.push({ name: 'screenshot', contentType: 'image/png', path }),
      () => {},
    )
  },
  clean: [async ({ context }, use) => {
    await reset(context.request)
    await use()
    await reset(context.request)
  }, { auto: true }],
})

export { expect }
