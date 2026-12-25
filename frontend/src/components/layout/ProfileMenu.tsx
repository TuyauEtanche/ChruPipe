/**
 * The profile circle at the top right on computers, on every side: a menu with
 * who is signed in and the shared part (AccountMenuItems). Phones open the
 * sliding menu (Sidebar) from the circle at the left instead.
 */
import { useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import AccountMenuItems from './AccountMenuItems'

export default function ProfileMenu({ username }: { username: string }) {
  const [open, setOpen] = useState(false)
  const circle = useRef<HTMLButtonElement>(null)
  const { pathname } = useLocation()
  const close = () => { setOpen(false); circle.current?.focus() }
  useEffect(() => setOpen(false), [pathname])
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])
  return (
    <div className="relative ml-1 hidden shrink-0 md:block">
      <button ref={circle} type="button" onClick={() => setOpen(o => !o)} aria-expanded={open}
        aria-label="Account and menu" title={`Signed in as ${username}`}
        className="flex h-11 w-11 shrink-0 items-center justify-center">
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-red-600 text-sm font-semibold text-white">
          {username.trim().charAt(0).toUpperCase()}
        </span>
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={close} />
          <div role="dialog" aria-label="Profile menu"
            className="absolute right-0 top-full z-50 mt-2 w-64 rounded-xl border border-neutral-800 bg-neutral-900 py-3 shadow-2xl">
            <p className="truncate px-4 pb-2 text-sm text-neutral-400">Signed in as <span className="text-primary">{username}</span></p>
            <AccountMenuItems onNavigate={close} />
          </div>
        </>
      )}
    </div>
  )
}
