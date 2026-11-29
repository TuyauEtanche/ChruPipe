/** What the server says is deployed, from /version.json (written at build time) */
export interface DeployedVersion {
  version: string
  build: string
}

/** Reads /version.json's contents; anything malformed (e.g. the dev server's HTML fallback) gives null */
export function parseDeployedVersion(data: unknown): DeployedVersion | null {
  if (!data || typeof data !== 'object') return null
  const { version, build } = data as Record<string, unknown>
  if (typeof version !== 'string' || !version) return null
  return { version, build: typeof build === 'string' ? build : '' }
}

/**
 * Whether the server has a different build than the one running here.
 * Commit codes are compared when both sides have one (a new push without a
 * version bump still counts); otherwise the version numbers.
 */
export function isNewerDeploy(
  running: DeployedVersion,
  deployed: DeployedVersion | null,
): boolean {
  if (!deployed) return false
  if (running.build && deployed.build) return running.build !== deployed.build
  return running.version !== deployed.version
}

/** How often to look for a new version while the app is open */
export const UPDATE_CHECK_INTERVAL_MS = 5 * 60 * 1000

/** Shortest gap between checks you start from the version button */
export const MANUAL_CHECK_COOLDOWN_MS = 15 * 1000

/** Milliseconds left before another manual check is allowed (0 = allowed now) */
export function manualCheckWait(lastManualCheckAt: number | null, now: number): number {
  if (lastManualCheckAt === null) return 0
  return Math.max(0, lastManualCheckAt + MANUAL_CHECK_COOLDOWN_MS - now)
}
