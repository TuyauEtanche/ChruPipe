/**
 * The app has two faces sharing one login, settings and downloads:
 * "ChruPipe" (videos) and "ChruPipe Music". The selector at the top of the
 * menu switches between them; the menu then shows only that side's pages.
 *
 * The mode is remembered (so the app reopens where you left it) and follows
 * the page you are on: opening a /music link switches to Music, opening a
 * video switches to Videos. Pages both sides share (On this device, Settings)
 * keep the current mode.
 */
import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export type AppMode = 'videos' | 'music'

export const MODE_NAMES: Record<AppMode, string> = {
  videos: 'ChruPipe',
  music: 'ChruPipe Music',
}

/** Where each mode starts */
export const MODE_HOME: Record<AppMode, string> = {
  videos: '/',
  music: '/music',
}

/** Pages both modes use: they keep whichever mode you were in */
const SHARED = ['/offline', '/settings']

/** Which mode a page belongs to, or null when both modes share it */
export function modeForPath(pathname: string): AppMode | null {
  const under = (base: string) => pathname === base || pathname.startsWith(base + '/')
  if (SHARED.some(under)) return null
  if (under('/music')) return 'music'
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
  return mode === 'music' && pathname === MODE_HOME.videos ? MODE_HOME.music : null
}

/**
 * Where the logo at the top takes you: the videos home on the videos side;
 * on the Music side (logo only) back to the videos side, where you left it.
 */
export function logoTarget(state: Pick<ModeState, 'lastPath'>, mode: AppMode): { path: string; mode: AppMode } {
  return mode === 'music'
    ? { path: switchTarget(state, 'videos'), mode: 'videos' }
    : { path: MODE_HOME.videos, mode: 'videos' }
}
