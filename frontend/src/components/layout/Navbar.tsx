/**
 * Navbar.tsx
 *
 * Top navigation bar containing:
 * - App logo / home button
 * - Service selector (YouTube, SoundCloud, PeerTube, etc.)
 * - Search input
 * - The account menu button (left on phones, right on computers)
 *
 * The selected service is stored in the URL as ?service= so it persists
 * across navigation and can be bookmarked.
 */

import { useState } from 'react'
import { useAuth } from '../auth/AuthGate'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { Search } from 'lucide-react'
import { useVideoSearch } from './useVideoSearch'
import SearchEntries from './SearchEntries'
import ServiceSelector from '../common/ServiceSelector'
import { MODE_HOME, MODE_NAMES, useModeStore } from '../../mode/appMode'
import ModeSwitch from '../../mode/ModeSwitch'
import { HistoryArrows, HomeButton, SEARCH_INPUT, SEARCH_ROW, SideSearchBox } from '../../music/desktop/TopBarParts'
import ProfileMenu from './ProfileMenu'

/** The phone menu button, which gets the focus back when the menu closes */
export const MENU_BUTTON_ID = 'account-menu-button'

interface NavbarProps {
  onToggleSidebar: () => void
  menuOpen?: boolean
}

export default function Navbar({ onToggleSidebar, menuOpen = false }: NavbarProps) {
  const { user } = useAuth()
  // ChruPipe Music has its own search box (computers) and Search tab (phones)
  const mode = useModeStore(s => s.mode)
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const { pathname } = useLocation()

  // Preserve the currently selected service across searches
  const [service, setService] = useState(
    searchParams.get('service') ?? 'youtube'
  )

  // Computers' box; phones search on the Search page
  const search = useVideoSearch({ service, enabled: mode === 'videos' })
  const { query, setQuery, setOpen, active, showList, onKeyDown } = search

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault()
    search.submit(query)
  }

  return (
    <nav className="bg-neutral-900 border-b border-neutral-800 z-50 shrink-0
                   px-3 py-2 pt-[max(0.5rem,env(safe-area-inset-top))] md:px-4 md:py-0 md:pt-0 md:h-14">
      <div className="flex flex-col gap-2 md:h-full md:flex-row md:items-center md:gap-3">
        {/* On phones: logo left, actions right, search on its own row below.
            On wider screens this wrapper "dissolves" (md:contents) so logo,
            search and actions sit in one row with the actions at the far right. */}
        <div className="flex items-center justify-between gap-2 md:contents">
          <div className="flex items-center gap-2 md:order-1 md:shrink-0">
            {/* Phones: your profile circle opens the menu, on every side */}
            <button
              id={MENU_BUTTON_ID}
              type="button"
              onClick={onToggleSidebar}
              className="md:hidden flex h-11 w-11 shrink-0 items-center justify-center"
              aria-label="Account and menu"
              aria-expanded={menuOpen}
              title={`Menu · signed in as ${user.username}`}
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-red-600 text-sm font-semibold text-white">
                {user.username.trim().charAt(0).toUpperCase()}
              </span>
            </button>

            {/* Logo: this side's home. Computers only: on phones it's at the
                top of the menu, to leave room for the switch */}
            <button
              onClick={() => navigate(MODE_HOME[mode])}
              className="hidden shrink-0 md:block"
              aria-label="Go home"
              title={`${MODE_NAMES[mode]} home`}
            >
              <img src="/icon.svg" alt="" className="w-8 h-8" />
            </button>

            {/* Videos | Music, always in sight */}
            <ModeSwitch />

            {/* Computers: back and forward, after the switch so the logo and switch
                line up the same on every side. Videos' picker and box need the room below lg. */}
            <HistoryArrows className={mode === 'videos' ? 'lg:flex' : 'md:flex'} />
          </div>

          {/* Computers: the profile circle at the far right */}
          <div className="hidden md:order-3 md:ml-auto md:flex md:shrink-0 md:items-center">
            <ProfileMenu username={user.username} />
          </div>
        </div>

        {mode === 'music' && (
          <SideSearchBox home="/music" homeLabel="Music home" label="Search music" placeholder="What do you want to listen to?"
            search={q => q ? `/music/search?q=${encodeURIComponent(q)}&type=songs` : '/music/search'} />
        )}
        {mode === 'archive' && (
          <SideSearchBox home="/archive" homeLabel="Archive home" label="Search VODs" placeholder="Search VODs"
            current={pathname === '/archive/search' ? searchParams.get('q') ?? '' : ''}
            search={q => q ? `/archive/search?q=${encodeURIComponent(q)}` : '/archive/search'} />
        )}

        {/* Service selector + search bar (videos only) */}
        {mode === 'videos' && <div className={SEARCH_ROW}>
          <HomeButton to="/" label="Videos home" />
          <form onSubmit={handleSearch} className="flex min-w-0 flex-1 gap-2">
          <div className="shrink-0 lg:min-w-[150px]">
            <ServiceSelector value={service} onChange={setService} className="h-10 !rounded-full md:w-28 lg:w-full" />
          </div>

          <div className="relative flex-1 min-w-0">
            <Search size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
            <input
              type="text"
              value={query}
              onChange={e => {
                setQuery(e.target.value)
                setOpen(true)
              }}
              onFocus={() => setOpen(true)}
              onKeyDown={onKeyDown}
              role="combobox"
              aria-expanded={showList}
              aria-controls="video-search-list"
              aria-autocomplete="list"
              aria-activedescendant={active >= 0 ? `video-search-opt-${active}` : undefined}
              autoComplete="off"
              onBlur={() => setTimeout(() => setOpen(false), 150)}
              placeholder={`Search ${service === 'youtube' ? 'YouTube' : service}...`}
              className={`${SEARCH_INPUT} !pr-12`}
              aria-label="Search"
            />
            {showList && (
              <div id="video-search-list" role="listbox" aria-label="Search suggestions"
                   className="absolute left-0 right-0 top-full mt-2 z-50 bg-neutral-900 border border-neutral-700 rounded-lg shadow-xl overflow-hidden max-h-[70vh] overflow-y-auto overscroll-y-contain">
                <SearchEntries search={search} idPrefix="video-search" />
              </div>
            )}
            <button
              type="submit"
              className="absolute right-2 top-1/2 -translate-y-1/2
                         p-1.5 hover:bg-neutral-700 rounded-lg transition-colors"
              aria-label="Submit search"
            >
              <Search size={18} className="text-neutral-400" />
            </button>
          </div>
          </form>
        </div>}
      </div>
    </nav>
  )
}
