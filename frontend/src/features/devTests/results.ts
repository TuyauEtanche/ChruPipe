/**
 * What the owner answered. A result is saved on the phone first, then sent to the Dev server; which
 * check is due follows from the results, the phone's own and the server's.
 */
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { api } from '../../api/client'
import { musicLogText } from '../../player/diagnostics'
import { APP_VERSION, GIT_SHA } from '../../version'
import type { Check } from './checks'

export type Outcome = 'pass' | 'fail' | 'skip'

export interface CheckResult {
  /** Made on the phone, so the server keeps only one copy */
  id: string
  checkId: string
  revision: number
  outcome: Outcome
  note: string
  version: string
  build: string
  browser: string
  homeScreen: boolean
  screen: string
  start: string
  end: string
  log?: string
}

/** One as the server lists it: its own id is `serverId`, the log is asked for apart */
export type ServerResult = CheckResult & { serverId: string }

/** `refused`: the server answered but did not take it; it is still unsent */
type LocalResult = CheckResult & { sent: boolean; refused?: boolean }

const NOTE_LIMIT = 1000
/** The newest lines of the player log, measured as sent: the server's limit (128 KB) counts bytes */
const LOG_BYTES = 90_000
const KEPT = 50

export const checksApi = {
  list: () => api.get<ServerResult[]>('/dev-tests/checks').then(r => r.data),
  log: (serverId: string) =>
    api.get<ServerResult>(`/dev-tests/checks/${encodeURIComponent(serverId)}`).then(r => r.data.log ?? ''),
  send: (result: CheckResult) => api.post('/dev-tests/checks', result),
}

export function newestOfLog(log: string, limit = LOG_BYTES): string {
  const size = (text: string) => new TextEncoder().encode(JSON.stringify(text)).length
  let kept = log
  while (size(kept) > limit) kept = kept.slice(-Math.floor(kept.length * Math.min(0.9, limit / size(kept))))
  return kept
}

export function inHomeScreenApp(): boolean {
  const standalone = (navigator as Navigator & { standalone?: boolean }).standalone
  return standalone ?? !!window.matchMedia?.('(display-mode: standalone)').matches
}

const fromIphone = (browser: string) => /iPhone/.test(browser)

export function rightPlace(check: Check, homeScreen: boolean): boolean {
  return check.where === 'either' || (check.where === 'home-screen app') === homeScreen
}

export interface DueCheck {
  check: Check
  reported: boolean
  skipped: boolean
}

/**
 * Due while the current revision has no Pass from an iPhone. A skipped one goes last until the next
 * app version.
 */
export function dueChecks(checks: Check[], results: CheckResult[], version: string): DueCheck[] {
  const due: DueCheck[] = []
  for (const check of checks) {
    const own = results
      .filter(r => r.checkId === check.id && r.revision === check.revision)
      .sort((a, b) => a.end.localeCompare(b.end))
    if (own.some(r => r.outcome === 'pass' && fromIphone(r.browser))) continue
    const answered = own.filter(r => r.outcome !== 'skip')
    const latest = own[own.length - 1]
    due.push({
      check,
      reported: answered[answered.length - 1]?.outcome === 'fail',
      skipped: latest?.outcome === 'skip' && latest.version === version,
    })
  }
  return due.sort((a, b) => Number(a.skipped) - Number(b.skipped))
}

/** The phone's results and the server's, one of each */
export function allResults(local: CheckResult[], server: CheckResult[]): CheckResult[] {
  const known = new Set(server.map(r => r.id))
  return [...server, ...local.filter(r => !known.has(r.id))]
}

interface GuidedState {
  /** The check in progress: iOS can close the app while the phone is locked */
  current: { checkId: string; startedAt: string; note?: string } | null
  results: LocalResult[]
  /** Where the owner dragged the round button, from the top */
  buttonTop: number | null
  start: (checkId: string) => void
  stop: () => void
  /** The note being written, kept with the check so that closing the sheet or the app keeps it */
  draft: (note: string) => void
  moveButton: (top: number) => void
  answer: (check: Check, outcome: Outcome, note: string) => Promise<void>
}

export const useGuided = create<GuidedState>()(persist((set, get) => ({
  current: null,
  results: [],
  buttonTop: null,
  start: checkId => set({ current: { checkId, startedAt: new Date().toISOString() } }),
  stop: () => set({ current: null }),
  draft: note => set(state => ({ current: state.current && { ...state.current, note: note.slice(0, NOTE_LIMIT) } })),
  moveButton: buttonTop => set({ buttonTop }),
  answer: (check, outcome, note) => {
    const now = new Date().toISOString()
    const result: LocalResult = {
      // crypto.randomUUID needs https, which Dev's local address isn't
      id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`,
      checkId: check.id,
      revision: check.revision,
      outcome,
      note: note.slice(0, NOTE_LIMIT),
      version: APP_VERSION,
      build: GIT_SHA,
      browser: navigator.userAgent,
      homeScreen: inHomeScreenApp(),
      screen: `${window.screen.width}x${window.screen.height}`,
      start: get().current?.startedAt ?? now,
      end: now,
      log: newestOfLog(musicLogText()),
      sent: false,
    }
    // Unsent ones are never the ones dropped
    const older = get().results
    const sent = older.filter(r => r.sent).slice(-KEPT)
    set({ results: [...older.filter(r => !r.sent || sent.includes(r)), result] })
    return sendWaiting()
  },
}), { name: 'stavecast-dev-checks' }))

/** The server's answer, or null when there was none worth keeping (offline, signed out, restarting) */
async function post(result: CheckResult): Promise<number | null> {
  try {
    await checksApi.send(result)
    return 200
  } catch (error) {
    const status = (error as { response?: { status?: number } }).response?.status
    return status === 400 || status === 413 ? status : null
  }
}

let sending: Promise<void> | null = null
let again = false

/** Sends what hasn't arrived; one round at a time, so nothing is posted twice at once */
export function sendWaiting(): Promise<void> {
  if (sending) {
    again = true
    return sending
  }
  sending = (async () => {
    do {
      again = false
      for (const result of useGuided.getState().results.filter(r => !r.sent)) {
        const { sent: _sent, refused: _refused, ...body } = result
        let status = await post(body)
        // Too large: the answer matters more than its log
        if (status === 413) status = await post({ ...body, log: '' })
        if (status === null) continue
        const taken = status < 300
        useGuided.setState(state => ({
          results: state.results.map(r => r.id !== result.id ? r
            : taken ? { ...r, sent: true, refused: false, log: undefined } : { ...r, refused: true }),
        }))
      }
    } while (again)
  })().finally(() => { sending = null })
  return sending
}
