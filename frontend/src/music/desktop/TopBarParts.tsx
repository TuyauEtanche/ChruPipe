/**
 * Computers, ChruPipe Music: back/forward arrows, the middle of the top bar
 * (Home button and a search box) and the profile circle's menu (Videos/Music switch, Settings,
 * version), since the left side now holds Your Library.
 */
import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ChevronLeft, ChevronRight, Home, Search, Settings } from 'lucide-react'
import ModeSwitch from '../../mode/ModeSwitch'
import VersionButton from '../../components/updates/VersionButton'

/** Back and forward through the pages you opened, like a browser */
export function HistoryArrows() {
  const navigate = useNavigate()
  const arrow = 'flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-neutral-400 hover:bg-neutral-800 hover:text-primary'
  return (
    <div className="hidden items-center gap-1 md:flex">
      <button type="button" onClick={() => navigate(-1)} aria-label="Go back" title="Go back" className={arrow}>
        <ChevronLeft size={20} />
      </button>
      <button type="button" onClick={() => navigate(1)} aria-label="Go forward" title="Go forward" className={arrow}>
        <ChevronRight size={20} />
      </button>
    </div>
  )
}

export function MusicSearchBox() {
  const [query, setQuery] = useState('')
  const navigate = useNavigate()
  return (
    <div className="hidden items-center gap-2 md:order-2 md:mx-auto md:flex md:w-full md:max-w-2xl">
      <Link to="/music" aria-label="Music home" title="Home"
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-neutral-800 text-neutral-200 hover:bg-neutral-700">
        <Home size={20} />
      </Link>
      <form role="search" className="relative flex-1"
        onSubmit={e => {
          e.preventDefault()
          const q = query.trim()
          navigate(q ? `/music/search?q=${encodeURIComponent(q)}&type=songs` : '/music/search')
        }}>
        <Search size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
        <input type="text" value={query} onChange={e => setQuery(e.target.value)} enterKeyHint="search"
          placeholder="What do you want to listen to?" aria-label="Search music"
          className="h-10 w-full rounded-full bg-neutral-800 pl-10 pr-4 text-sm text-primary outline-none placeholder:text-neutral-400 focus:ring-2 focus:ring-red-600" />
      </form>
    </div>
  )
}

export function ProfileMenu({ username }: { username: string }) {
  const [open, setOpen] = useState(false)
  const close = () => setOpen(false)
  return (
    <div className="relative ml-1 hidden md:block">
      <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open}
        aria-label={`Account: ${username}`} title={`Signed in as ${username}`}
        className="flex h-8 w-8 items-center justify-center rounded-full bg-red-600 text-sm font-semibold text-white">
        {username.trim().charAt(0).toUpperCase()}
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={close} />
          <div role="dialog" aria-label="Profile menu"
            className="absolute right-0 top-full z-50 mt-2 w-64 rounded-xl border border-neutral-800 bg-neutral-900 py-3 shadow-2xl">
            <p className="truncate px-4 pb-2 text-sm text-neutral-400">Signed in as <span className="text-primary">{username}</span></p>
            <ModeSwitch onSwitched={close} />
            <Link to="/settings" onClick={close}
              className="mx-2 flex items-center gap-3 rounded-lg px-4 py-2.5 text-sm text-neutral-300 hover:bg-neutral-800 hover:text-primary">
              <Settings size={18} /> Settings
            </Link>
            <VersionButton />
          </div>
        </>
      )}
    </div>
  )
}
