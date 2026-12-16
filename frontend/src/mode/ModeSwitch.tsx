/**
 * The "Videos | Music | Archive" switch in the top bar, next to the logo, on both
 * sides and every screen size. Switching goes to the last page you had open
 * on that side (or its home). Music that is playing keeps playing.
 */
import { useEffect, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Archive, MonitorPlay, Music } from 'lucide-react'
import clsx from 'clsx'
import { useAuth } from '../components/auth/AuthGate'
import { openingRedirect, switchTarget, useModeStore, type AppMode } from './appMode'

export const MODE_LABELS: Record<AppMode, string> = { videos: 'Videos', music: 'Music', archive: 'Archive' }

const OPTIONS: { mode: AppMode; icon: typeof Music }[] = [
  { mode: 'videos', icon: MonitorPlay },
  { mode: 'music', icon: Music },
  { mode: 'archive', icon: Archive },
]

export default function ModeSwitch() {
  const current = useModeStore(s => s.mode)
  const navigate = useNavigate()

  const choose = (mode: AppMode) => {
    if (mode === current) return
    const store = useModeStore.getState()
    navigate(switchTarget(store, mode))
    store.setMode(mode)
  }

  return (
    <div role="group" aria-label="Videos, music or archive"
      className="flex shrink-0 items-center rounded-full bg-neutral-800 p-0.5">
      {OPTIONS.map(({ mode, icon: Icon }) => {
        const active = mode === current
        return (
          // Phones: the pill you are on keeps its label, the others are just an icon (40 px square to tap),
          // so three modes fit next to the profile circle. md and up: every pill has its label.
          <button key={mode} type="button" onClick={() => choose(mode)} aria-pressed={active} aria-label={MODE_LABELS[mode]}
            className={clsx(
              'flex min-h-10 items-center justify-center gap-1.5 rounded-full text-sm font-semibold transition-colors md:min-h-0 md:min-w-0 md:px-3 md:py-1.5',
              active ? 'bg-red-600 px-3 text-white' : 'min-w-10 text-neutral-400 hover:text-primary',
            )}>
            <Icon size={16} aria-hidden="true" />
            {active ? MODE_LABELS[mode] : <span className="sr-only md:not-sr-only">{MODE_LABELS[mode]}</span>}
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
    store.visit(location.pathname + location.search + location.hash)
  }, [location, navigate, serverUnreachable])

  return null
}
