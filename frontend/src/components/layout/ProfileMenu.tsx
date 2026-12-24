/**
 * The profile circle at the top right, on both sides: a menu with who is
 * signed in, Settings, Admin (admins only) and the version (tap it to check for updates).
 */
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Settings, ShieldCheck } from 'lucide-react'
import { useAuth } from '../auth/AuthGate'
import VersionButton from '../updates/VersionButton'

export default function ProfileMenu({ username, phone = true }: { username: string; phone?: boolean }) {
  const [open, setOpen] = useState(false)
  const close = () => setOpen(false)
  const { user } = useAuth()
  return (
    <div className={phone ? 'relative ml-1 shrink-0' : 'relative ml-1 hidden shrink-0 md:block'}>
      <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open}
        aria-label={`Account: ${username}`} title={`Signed in as ${username}`}
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-red-600 text-sm font-semibold text-white">
        {username.trim().charAt(0).toUpperCase()}
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={close} />
          <div role="dialog" aria-label="Profile menu"
            className="absolute right-0 top-full z-50 mt-2 w-64 rounded-xl border border-neutral-800 bg-neutral-900 py-3 shadow-2xl">
            <p className="truncate px-4 pb-2 text-sm text-neutral-400">Signed in as <span className="text-primary">{username}</span></p>
            <Link to="/settings" onClick={close}
              className="mx-2 flex items-center gap-3 rounded-lg px-4 py-2.5 text-sm text-neutral-300 hover:bg-neutral-800 hover:text-primary">
              <Settings size={18} /> Settings
            </Link>
            {user.isAdmin && (
              <Link to="/admin" onClick={close}
                className="mx-2 flex items-center gap-3 rounded-lg px-4 py-2.5 text-sm text-neutral-300 hover:bg-neutral-800 hover:text-primary">
                <ShieldCheck size={18} /> Admin
              </Link>
            )}
            <VersionButton />
          </div>
        </>
      )}
    </div>
  )
}
