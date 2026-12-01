/**
 * ChruPipe Music on computers: the player bar at the bottom and the panel
 * on the right. Pure helpers (tested). Your Library is in ./yourLibrary.ts.
 */
import type { SidePanel } from './useMusicStore'

/** Pressing the queue (or song) button again closes the panel */
export function nextPanel(current: SidePanel, wanted: SidePanel): SidePanel {
  return current === wanted ? 'hidden' : wanted
}

export function clampVolume(volume: number): number {
  if (!Number.isFinite(volume)) return 1
  return Math.min(1, Math.max(0, volume))
}

/**
 * Clicking the cover in the player bar: the panel on the right shows the
 * song (where there is room for it, wide screens); otherwise full screen.
 */
export function coverClickOpens(wideScreen: boolean): 'panel' | 'fullScreen' {
  return wideScreen ? 'panel' : 'fullScreen'
}
