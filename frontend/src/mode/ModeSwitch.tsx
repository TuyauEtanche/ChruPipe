/**
 * The "Videos | Music | Archive" switch in the top bar, next to the logo, on
 * every side (the ones the profile has, see sides.ts) and every screen size. Switching goes to the last page you had open
 * on that side (or its home). Music that is playing keeps playing.
 */
import { useEffect, useLayoutEffect, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import clsx from 'clsx'
import { useAuth } from '../components/auth/AuthGate'
import { modeForPath, openingRedirect, switchTarget, useModeStore, type AppMode } from './appMode'
import { useSides } from './useSides'

export default function ModeSwitch() {
  const current = useModeStore(s => s.mode)
  const navigate = useNavigate()
  const sides = useSides()
  // "Videos, music or archive", for the sides shown
  const names = sides.map((side, i) => (i === 0 ? side.label : side.label.toLowerCase()))
  const groupName = `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}`

  const choose = (mode: AppMode) => {
    if (mode === current) return
    const store = useModeStore.getState()
    navigate(switchTarget(store, mode))
    store.setMode(mode)
  }

  return (
    <div role="group" aria-label={groupName}
      className="flex shrink-0 items-center rounded-full bg-neutral-800 p-0.5">
      {sides.map(({ id: mode, label, icon: Icon }) => {
        const active = mode === current
        return (
          // Phones: the pill you are on keeps its label, the others are just an icon (40 px square to tap),
          // so three sides fit next to the profile circle. md and up: every pill has its label.
          <button key={mode} type="button" onClick={() => choose(mode)} aria-pressed={active} aria-label={label}
            className={clsx(
              'flex min-h-10 items-center justify-center gap-1.5 rounded-full text-sm font-semibold transition-colors md:min-h-0 md:min-w-0 md:px-3 md:py-1.5',
              active ? 'bg-red-600 px-3 text-white' : 'min-w-10 text-neutral-400 hover:text-primary',
            )}>
            <Icon size={16} aria-hidden="true" />
            {active ? label : <span className="sr-only md:not-sr-only">{label}</span>}
          </button>
        )
      })}
    </div>
  )
}

/**
 * Keeps the mode in step with the page: remembers each page per mode, and
 * when the app opens on the videos home while Music was the last mode,
 * goes to the Music home instead.
 */
export function ModeSync() {
  const location = useLocation()
  const navigate = useNavigate()
  const opened = useRef(false)
  const { offline: serverUnreachable } = useAuth()
  const sides = useSides()
  const mode = useModeStore(s => s.mode)
  const shown = sides.map(side => side.id).join(',')

  // A remembered side this profile doesn't have (another profile on this
  // device, or switched off here or elsewhere): Videos, before anything is painted
  useLayoutEffect(() => {
    if (!shown.split(',').includes(mode)) useModeStore.getState().leave(mode)
  }, [mode, shown])

  useEffect(() => {
    const store = useModeStore.getState()
    if (!opened.current) {
      opened.current = true
      const redirect = openingRedirect(store.mode, location.pathname, serverUnreachable || !navigator.onLine)
      if (redirect) {
        navigate(redirect, { replace: true })
        return
      }
    }
    // A page of a side that's off is on its way to Home (SideRoute): don't follow it
    const side = modeForPath(location.pathname)
    if (side && !shown.split(',').includes(side)) return
    store.visit(location.pathname + location.search + location.hash)
  }, [location, navigate, serverUnreachable, shown])

  return null
}
