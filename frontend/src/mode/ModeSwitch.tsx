/**
 * Selector at the top of the menu: "ChruPipe" (videos) or "ChruPipe Music".
 * Switching goes to the last page you had open on that side (or its home).
 * Music that is playing keeps playing.
 */
import { useEffect, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { MonitorPlay, Music } from 'lucide-react'
import clsx from 'clsx'
import { useAuth } from '../components/auth/AuthGate'
import { MODE_NAMES, openingRedirect, switchTarget, useModeStore, type AppMode } from './appMode'

const OPTIONS: { mode: AppMode; icon: typeof Music }[] = [
  { mode: 'videos', icon: MonitorPlay },
  { mode: 'music', icon: Music },
]

export default function ModeSwitch({ onSwitched }: { onSwitched?: () => void }) {
  const current = useModeStore(s => s.mode)
  const navigate = useNavigate()

  const choose = (mode: AppMode) => {
    if (mode !== current) {
      const store = useModeStore.getState()
      navigate(switchTarget(store, mode))
      store.setMode(mode)
    }
    onSwitched?.()
  }

  return (
    <div role="group" aria-label="Videos or music"
      className="mx-2 mb-3 flex flex-col gap-1 rounded-xl bg-neutral-950 p-1">
      {OPTIONS.map(({ mode, icon: Icon }) => {
        const active = mode === current
        return (
          <button key={mode} type="button" onClick={() => choose(mode)} aria-pressed={active}
            className={clsx(
              'flex items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm transition-colors',
              active
                ? 'bg-neutral-800 font-semibold text-primary'
                : 'text-neutral-400 hover:bg-neutral-800/60 hover:text-primary',
            )}>
            <Icon size={18} className={active ? 'text-red-500' : undefined} />
            {MODE_NAMES[mode]}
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
