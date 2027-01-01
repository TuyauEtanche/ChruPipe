/** What every test gets: the runner's session, a clean test profile and the watch on Dev's answers */
import { readFileSync } from 'node:fs'
import { test as base, expect, type APIRequestContext, type BrowserContext, type Page, type Request, type TestInfo } from '@playwright/test'

export interface Session {
  url: string
  cookies: { name: string; value: string; url: string }[]
  /** A second sign-in, for the test that signs out */
  spare?: { name: string; value: string; url: string }[]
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

/** Pages whose last report to the other devices said their song or episode plays */
const sounding = new WeakSet<Page>()
const playingReported = (request: Request) =>
  (request.postDataJSON() as { audio?: { playing?: boolean } | null } | null)?.audio?.playing === true
const isAudioReport = (url: string) => new URL(url).pathname === '/api/connect/audio'

/**
 * Stops a page's sound before it closes. A device that goes while its song plays stays listed for 30 s (it may only
 * be a locked phone), and the next test waits until none is listed.
 */
async function hush(page: Page) {
  if (!sounding.has(page)) return
  // Both under one catch: a page that is closed or stuck fails neither this test nor the next one
  await Promise.all([
    page.waitForResponse(r => isAudioReport(r.url()) && !playingReported(r.request()), { timeout: 5000 }),
    page.evaluate(() => (window as unknown as { __media: Set<HTMLMediaElement> }).__media.forEach(m => m.pause())),
  ]).catch(() => {}) // Closing goes on: the next test then waits the 30 s
}

/**
 * Leaves the watch party a page is in, before it closes: a party left behind by a failed test would show its invite
 * over the next tests' screens. Its own device id, so nobody else is touched. Never fails a test.
 */
async function leaveParty(page: Page) {
  await page.evaluate(async () => {
    const party = JSON.parse(sessionStorage.getItem('stavecast.party') ?? 'null') as { id: string } | null
    const deviceId = sessionStorage.getItem('chrupipe-connect-device-id')
    if (!party || !deviceId) return
    await fetch(`/api/party/${party.id}/leave`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'ChruPipe' },
      body: JSON.stringify({ deviceId }),
    })
  }).catch(() => {})
}

/** Records, on every page of a context, what Dev answered and what the app threw */
export async function watch(context: BrowserContext, seen: Watch, origin = new URL(session.url).origin) {
  context.on('page', page => page.on('pageerror', e => seen.pageErrors.push(e.message)))
  context.on('request', request => {
    if (!isAudioReport(request.url())) return
    const page = request.frame().page()
    if (playingReported(request)) sounding.add(page)
    else sounding.delete(page)
  })
  context.on('response', async response => {
    const url = new URL(response.url())
    if (url.origin !== origin || !url.pathname.startsWith('/api/')) return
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
    // Why something is paused: a browser rule refused play(), or the app paused it
    const calls: string[] = []
    ;(window as unknown as { __calls: string[] }).__calls = calls
    const record = (what: string) => { calls.push(what); if (calls.length > 8) calls.shift() }
    // The lock screen's buttons as the app set them, so a test can press them
    const lock: Record<string, MediaSessionActionHandler | null> = {}
    ;(window as unknown as { __lock: typeof lock }).__lock = lock
    if ('mediaSession' in navigator) {
      const set = navigator.mediaSession.setActionHandler.bind(navigator.mediaSession)
      navigator.mediaSession.setActionHandler = (action, handler) => {
        lock[action] = handler
        set(action, handler)
      }
    }
    const play = HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
      all.add(this)
      return play.call(this).catch((error: Error) => {
        record(`play() refused: ${error.name}`)
        throw error
      })
    }
    const pause = HTMLMediaElement.prototype.pause
    HTMLMediaElement.prototype.pause = function (this: HTMLMediaElement) {
      record(`pause() at ${this.currentTime.toFixed(1)} s`)
      pause.call(this)
    }
  })
}

/** On a failure, notes the refused plays and the pauses of a page */
async function noteCalls(page: Page, device: string, testInfo: TestInfo) {
  const calls = await page.evaluate(() => (window as unknown as { __calls?: string[] }).__calls ?? []).catch(() => [])
  if (calls.length) testInfo.annotations.push({ type: 'note', description: `${device}: ${calls.join(', ')}` })
}

/** When a test fails: the refused plays and pauses of its first page, and a picture of it */
export async function noteFailure(page: Page, testInfo: TestInfo) {
  if (testInfo.status === testInfo.expectedStatus) return
  await noteCalls(page, 'first device', testInfo)
  // Never a picture of a sign-in page
  if (await page.locator('input[type="password"]').count().catch(() => 1)) return
  // Small: it is also sent to Dev's /dev-tests page
  const path = testInfo.outputPath('failure.jpg')
  await page.screenshot({ path, type: 'jpeg', quality: 60, scale: 'css' }).then(
    () => testInfo.attachments.push({ name: 'screenshot', contentType: 'image/jpeg', path }),
    () => {},
  )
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
  for (const item of await api<{ id: number }[]>(request, 'GET', '/watchlist')) await api(request, 'DELETE', `/watchlist/${item.id}`)
  for (const list of await api<{ id: number; name: string }[]>(request, 'GET', '/playlists')) {
    if (list.name === 'e2e') await api(request, 'DELETE', `/playlists/${list.id}`)
  }
  for (const sub of await api<{ id: number }[]>(request, 'GET', '/subscriptions')) await api(request, 'DELETE', `/subscriptions/${sub.id}`)
  for (const id of await api<string[]>(request, 'GET', '/videos/hidden/ids')) {
    await api(request, 'DELETE', `/videos/hidden?id=${encodeURIComponent(id)}`)
  }
  for (const song of await api<{ id: string }[]>(request, 'GET', '/music/likes')) {
    await api(request, 'DELETE', `/music/likes/${encodeURIComponent(song.id)}`)
  }
  for (const list of await api<{ url: string }[]>(request, 'GET', '/music/saved')) {
    const listId = new URL(list.url).searchParams.get('list')
    if (listId) await api(request, 'DELETE', `/music/saved/${encodeURIComponent(listId)}`)
  }
  // The sides are the profile's own setting: only Videos and Music unless a test turns Archive on
  const { user } = await api<{ user: { id: number; enabledSides?: string[] } }>(request, 'GET', '/auth/status')
  // The answer to "two devices play" is the profile's: one test's must not change the next
  await api(request, 'PUT', '/synced/playback.together', { profile: user.id, value: null, ageMs: 0 })
  if (user.enabledSides?.includes('archive')) await api(request, 'PUT', '/profile/sides/archive', { enabled: false })
  // Copies on the server count against the profile's space, so none may stay. (Copies made for a phone are not
  // listed: the app deletes them once it has them, and the server a day later.)
  for (const download of await api<{ id: number }[]>(request, 'GET', '/downloads')) {
    await api(request, 'DELETE', `/downloads/${download.id}`)
  }
  await api(request, 'POST', '/podcasts/progress/clear', {})
  await api(request, 'POST', '/podcasts/history/clear', {})
  for (const list of await api<{ id: number; name: string }[]>(request, 'GET', '/music/playlists')) {
    if (list.name === 'e2e') await api(request, 'DELETE', `/music/playlists/${list.id}`)
  }
  const follows = await api<{ subscriptions: { show: { id: number } }[] }>(request, 'GET', '/podcasts/subscriptions')
  for (const follow of follows.subscriptions) await api(request, 'DELETE', `/podcasts/subscriptions/${follow.show.id}`)
}

/**
 * A device of an earlier test or run can stay connected for a while: the server only notices when it
 * writes to it. A new page would find it, and could send its video there. Clearing the queue makes the
 * server write to every device.
 */
export async function forgetEarlierDevices(request: APIRequestContext) {
  await expect.poll(async () => {
    await api(request, 'DELETE', '/queue')
    return (await api<{ devices: unknown[] }>(request, 'GET', '/connect')).devices.length
  }, { message: 'a device of an earlier test is still connected', timeout: 60_000, intervals: [1000] }).toBe(0)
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
  newDevice: async ({ browser, contextOptions, seen }, use, testInfo) => {
    const opened: BrowserContext[] = []
    await use(async () => {
      const context = await browser.newContext({ ...contextOptions, baseURL: session.url, serviceWorkers: 'block' })
      opened.push(context)
      await context.addCookies(session.cookies)
      await watch(context, seen)
      return context.newPage()
    })
    for (const context of opened) {
      // After the failure notes are read, or the pause would be among them
      if (testInfo.status !== testInfo.expectedStatus) {
        for (const page of context.pages()) await noteCalls(page, 'second device', testInfo)
      }
      for (const page of context.pages()) {
        await leaveParty(page)
        await hush(page)
      }
      await context.close()
    }
  },
  baseURL: async ({}, use) => use(session.url),
  page: async ({ page }, use, testInfo) => {
    await use(page)
    await noteFailure(page, testInfo)
    await leaveParty(page)
    await hush(page)
  },
  clean: [async ({ context }, use) => {
    await forgetEarlierDevices(context.request)
    await reset(context.request)
    await use()
    await reset(context.request)
  }, { auto: true }],
})

export { expect }
