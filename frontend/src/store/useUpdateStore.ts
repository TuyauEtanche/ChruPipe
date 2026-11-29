/**
 * Looks for a newer ChruPipe build on the server by reading /version.json
 * (written at build time, never cached by nginx). Checks every 5 minutes,
 * when you come back to the app, and when you tap the version in the menu
 * (at most once every 15 seconds). It never reloads by itself.
 */
import { create } from 'zustand'
import { APP_VERSION, GIT_SHA } from '../version'
import {
  type DeployedVersion, isNewerDeploy, manualCheckWait, parseDeployedVersion,
} from '../utils/updates'

const running: DeployedVersion = { version: APP_VERSION, build: GIT_SHA }

/** What the last check found; null until the first check finishes */
export type CheckResult = 'upToDate' | 'available' | 'failed' | null

interface UpdateState {
  available: DeployedVersion | null
  dismissed: boolean
  checking: boolean
  result: CheckResult
  lastManualCheckAt: number | null
  check: () => Promise<void>
  checkNow: () => Promise<void>
  dismiss: () => void
}

let inFlight: Promise<DeployedVersion | null> | null = null

async function fetchDeployed(): Promise<DeployedVersion | null> {
  // Share one request if several checks start at once
  inFlight ??= fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store' })
    .then(r => (r.ok ? r.json() : null))
    .then(parseDeployedVersion)
    .finally(() => { inFlight = null })
  return inFlight
}

export const useUpdateStore = create<UpdateState>((set, get) => ({
  available: null,
  dismissed: false,
  checking: false,
  result: null,
  lastManualCheckAt: null,

  /** Background check: quiet, keeps the last result if the network fails */
  check: async () => {
    try {
      const deployed = await fetchDeployed()
      if (isNewerDeploy(running, deployed)) {
        const prev = get().available
        // A newer push than the one you dismissed brings the banner back
        const changed = !prev || prev.build !== deployed!.build || prev.version !== deployed!.version
        set({ available: deployed, result: 'available', dismissed: changed ? false : get().dismissed })
      } else if (deployed && !get().available) {
        set({ result: 'upToDate' })
      }
    } catch {
      /* offline or server restarting: keep the last result, try again next time */
    }
  },

  /** From the version button: rate-limited, shows what it found */
  checkNow: async () => {
    const now = Date.now()
    if (get().checking || manualCheckWait(get().lastManualCheckAt, now) > 0) return
    set({ checking: true, lastManualCheckAt: now })
    try {
      const deployed = await fetchDeployed()
      if (isNewerDeploy(running, deployed)) {
        set({ available: deployed, result: 'available', dismissed: false, checking: false })
      } else {
        set({ result: deployed ? 'upToDate' : 'failed', checking: false })
      }
    } catch {
      set({ result: 'failed', checking: false })
    }
  },

  dismiss: () => set({ dismissed: true }),
}))
