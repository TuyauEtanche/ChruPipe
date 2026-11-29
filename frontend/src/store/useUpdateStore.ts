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

/** idle → checking → upToDate (shown briefly after a manual check) | failed */
export type CheckState = 'idle' | 'checking' | 'upToDate' | 'failed'

interface UpdateState {
  available: DeployedVersion | null
  dismissed: boolean
  checkState: CheckState
  lastManualCheckAt: number | null
  check: () => Promise<void>
  checkNow: () => Promise<void>
  dismiss: () => void
}

let resetTimer: ReturnType<typeof setTimeout> | undefined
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
  checkState: 'idle',
  lastManualCheckAt: null,

  /** Background check: quiet, keeps the last result if the network fails */
  check: async () => {
    try {
      const deployed = await fetchDeployed()
      if (isNewerDeploy(running, deployed)) {
        const prev = get().available
        // A newer push than the one you dismissed brings the banner back
        const changed = !prev || prev.build !== deployed!.build || prev.version !== deployed!.version
        set({ available: deployed, dismissed: changed ? false : get().dismissed })
      }
    } catch {
      /* offline or server restarting: try again next time */
    }
  },

  /** From the version button: rate-limited, shows what it found */
  checkNow: async () => {
    const now = Date.now()
    if (get().checkState === 'checking' || manualCheckWait(get().lastManualCheckAt, now) > 0) return
    clearTimeout(resetTimer)
    set({ checkState: 'checking', lastManualCheckAt: now })
    try {
      const deployed = await fetchDeployed()
      if (isNewerDeploy(running, deployed)) {
        set({ available: deployed, dismissed: false, checkState: 'idle' })
        return
      }
      set({ checkState: deployed ? 'upToDate' : 'failed' })
    } catch {
      set({ checkState: 'failed' })
    }
    resetTimer = setTimeout(() => set({ checkState: 'idle' }), 4000)
  },

  dismiss: () => set({ dismissed: true }),
}))
