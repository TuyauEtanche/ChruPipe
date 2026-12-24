/**
 * The app has three faces sharing one login, settings and downloads:
 * "ChruPipe" (videos), "ChruPipe Music" and "ChruPipe Archive" (streamer VODs
 * from outside archives). The selector at the top of the
 * menu switches between them; the menu then shows only that side's pages.
 *
 * The mode is remembered (so the app reopens where you left it) and follows
 * the page you are on: opening a /music link switches to Music, opening a
 * video switches to Videos. Pages both sides share (On this device, Settings, Admin)
 * keep the current mode.
 */
import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export type AppMode = 'videos' | 'music' | 'archive'

export const MODE_NAMES: Record<AppMode, string> = {
  videos: 'StaveCast',
  music: 'StaveCast Music',
  archive: 'StaveCast Archive',
}

/** Where each mode starts */
export const MODE_HOME: Record<AppMode, string> = {
  videos: '/',
  music: '/music',
  archive: '/archive',
}

/** Pages both modes use: they keep whichever mode you were in */
const SHARED = ['/offline', '/settings', '/admin']

/** Which mode a page belongs to, or null when both modes share it */
export function modeForPath(pathname: string): AppMode | null {
  const under = (base: string) => pathname === base || pathname.startsWith(base + '/')
  if (SHARED.some(under)) return null
  if (under('/music')) return 'music'
  if (under('/archive')) return 'archive'
  return 'videos'
}

interface ModeState {
  mode: AppMode
  /** Last page visited in each mode, so switching back returns there */
  lastPath: Record<AppMode, string>
  setMode: (mode: AppMode) => void
  /** Called on every page change: follows the page and remembers it */
  visit: (path: string) => void
}

/** What is saved across restarts: only the mode (the app reopens on its home) */
export const savedModeState = (s: { mode: AppMode }) => ({ mode: s.mode })

export const useModeStore = create<ModeState>()(
  persist(
    (set) => ({
      mode: 'videos',
      lastPath: { ...MODE_HOME },
      setMode: (mode) => set({ mode }),
      visit: (path) => set((s) => {
        const pathname = path.split(/[?#]/)[0]
        const mode = modeForPath(pathname) ?? s.mode
        return { mode, lastPath: { ...s.lastPath, [mode]: path } }
      }),
    }),
    {
      name: 'chrupipe-mode',
      partialize: (s) => savedModeState(s),
    },
  ),
)

/** Where the selector takes you when switching to `mode` */
export function switchTarget(state: Pick<ModeState, 'lastPath'>, mode: AppMode): string {
  const path = state.lastPath[mode]
  // A remembered shared page (Settings…) would not look like a switch
  return path && modeForPath(path.split(/[?#]/)[0]) === mode ? path : MODE_HOME[mode]
}

/**
 * On opening the app: where to go instead of `pathname`, or null to stay.
 * With no connection the app opens on "On this device" instead (OfflineBanner).
 */
export function openingRedirect(mode: AppMode, pathname: string, offline = false): string | null {
  if (offline) return null
  return mode !== 'videos' && pathname === MODE_HOME.videos ? MODE_HOME[mode] : null
}

