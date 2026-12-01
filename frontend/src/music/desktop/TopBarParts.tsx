/**
 * Computers, ChruPipe Music: back/forward arrows, the middle of the top bar
 * (Home button and a search box).
 */
import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ChevronLeft, ChevronRight, Home, Search } from 'lucide-react'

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
