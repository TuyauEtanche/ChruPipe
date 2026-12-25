/**
 * Computers, ChruPipe Music: back/forward arrows, the middle of the top bar
 * (Home button and a search box).
 */
import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ChevronLeft, ChevronRight, Home, Search } from 'lucide-react'

/** Back and forward through the pages you opened, like a browser */
export function HistoryArrows({ className = 'md:flex' }: { className?: string }) {
  const navigate = useNavigate()
  const arrow = 'flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-neutral-400 hover:bg-neutral-800 hover:text-primary'
  return (
    <div className={`hidden items-center gap-1 ${className}`}>
      <button type="button" onClick={() => navigate(-1)} aria-label="Go back" title="Go back" className={arrow}>
        <ChevronLeft size={20} />
      </button>
      <button type="button" onClick={() => navigate(1)} aria-label="Go forward" title="Go forward" className={arrow}>
        <ChevronRight size={20} />
      </button>
    </div>
  )
}

/** The round Home button, to where the side starts */
export function HomeButton({ to, label }: { to: string; label: string }) {
  return (
    <Link to={to} aria-label={label} title="Home"
      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-neutral-800 text-neutral-200 hover:bg-neutral-700">
      <Home size={20} />
    </Link>
  )
}

/** The one look of the top bar's search box */
export const SEARCH_INPUT =
  'h-10 w-full rounded-full bg-neutral-800 pl-10 pr-4 text-sm text-primary outline-none placeholder:text-neutral-400 focus:ring-2 focus:ring-red-600'

/** Home and the box, in the middle of the top bar */
export const SEARCH_ROW = 'hidden items-center gap-2 md:order-2 md:mx-auto md:flex md:w-full md:min-w-0 md:max-w-2xl'

/** A box where Enter opens the side's search page. `current` is what that page is showing. */
export function SideSearchBox({ home, homeLabel, label, placeholder, current = '', search }: {
  home: string
  homeLabel: string
  label: string
  placeholder: string
  current?: string
  /** The search page for these words (none: the empty search page) */
  search: (query: string) => string
}) {
  const [query, setQuery] = useState(current)
  const navigate = useNavigate()
  // The box follows the address (Back, a link)
  useEffect(() => setQuery(current), [current])
  return (
    <div className={SEARCH_ROW}>
      <HomeButton to={home} label={homeLabel} />
      <form role="search" className="relative min-w-0 flex-1"
        onSubmit={e => { e.preventDefault(); navigate(search(query.trim())) }}>
        <Search size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
        <input type="text" value={query} onChange={e => setQuery(e.target.value)} enterKeyHint="search"
          placeholder={placeholder} aria-label={label} className={SEARCH_INPUT} />
      </form>
    </div>
  )
}
