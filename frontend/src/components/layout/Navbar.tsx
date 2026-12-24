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
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Search } from 'lucide-react'
import { useVideoSearch } from './useVideoSearch'
import SearchEntries from './SearchEntries'
import ServiceSelector from '../common/ServiceSelector'
import { MODE_HOME, MODE_NAMES, useModeStore } from '../../mode/appMode'
import ModeSwitch from '../../mode/ModeSwitch'
import { HistoryArrows, MusicSearchBox } from '../../music/desktop/TopBarParts'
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
          <div className="flex items-center gap-2 md:order-1">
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

            {/* ChruPipe Music on computers: back and forward, after the switch so
                the logo and switch line up the same on both sides */}
            {mode === 'music' && <HistoryArrows />}
          </div>

          {/* Computers: the profile circle at the far right */}
          <div className="hidden md:order-3 md:ml-auto md:flex md:shrink-0 md:items-center">
            <ProfileMenu username={user.username} />
          </div>
        </div>

        {mode === 'music' && <MusicSearchBox />}

        {/* Service selector + search bar (videos only) */}
        {mode === 'videos' && <form onSubmit={handleSearch} className="hidden w-full gap-2 md:flex md:order-2 md:flex-1 md:max-w-2xl md:mx-auto">
          <div className="md:min-w-[150px] shrink-0">
            <ServiceSelector value={service} onChange={setService} className="h-10 md:h-auto" />
          </div>

          <div className="relative flex-1 min-w-0">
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
              className="input pr-12 h-10 md:h-auto"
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
        </form>}
      </div>
    </nav>
  )
}
