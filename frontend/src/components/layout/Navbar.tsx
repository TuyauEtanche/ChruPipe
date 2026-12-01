/**
 * Navbar.tsx
 *
 * Top navigation bar containing:
 * - App logo / home button
 * - Service selector (YouTube, SoundCloud, PeerTube, etc.)
 * - Search input
 * - Theme toggle
 *
 * The selected service is stored in the URL as ?service= so it persists
 * across navigation and can be bookmarked.
 */

import { useState } from 'react'
import clsx from 'clsx'
import { useAuth } from '../auth/AuthGate'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Search, Sun, Moon, Menu, Clock3, X } from 'lucide-react'
import { useAppStore } from '../../store/useAppStore'
import ServiceSelector from '../common/ServiceSelector'
import { MODE_HOME, MODE_NAMES, logoTarget, useModeStore } from '../../mode/appMode'
import { HistoryArrows, MusicSearchBox, ProfileMenu } from '../../music/desktop/TopBarParts'

interface NavbarProps {
  onToggleSidebar: () => void
}

export default function Navbar({ onToggleSidebar }: NavbarProps) {
  const { user } = useAuth()
  const [query, setQuery]         = useState('')
  const navigate                  = useNavigate()
  const [searchParams]            = useSearchParams()
  const {
    theme,
    toggleTheme,
    addRecentSearch,
    recentSearches,
    removeRecentSearch,
  } = useAppStore()
  const [showSearchHistory, setShowSearchHistory] = useState(false)
  // ChruPipe Music has its own search box (computers) and Search tab (phones)
  const mode = useModeStore(s => s.mode)

  // Preserve the currently selected service across searches
  const [service, setService] = useState(
    searchParams.get('service') ?? 'youtube'
  )

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault()
    if (!query.trim()) return
    submitSearch(query.trim())
  }

  const submitSearch = (searchQuery: string) => {
    addRecentSearch(searchQuery)
    setQuery(searchQuery)
    setShowSearchHistory(false)
    navigate(`/search?q=${encodeURIComponent(searchQuery)}&service=${service}`)
  }

  const matchingSearches = recentSearches.filter(search =>
    !query.trim() || search.toLowerCase().includes(query.trim().toLowerCase())
  )

  return (
    <nav className="bg-neutral-900 border-b border-neutral-800 z-50 shrink-0
                   px-3 py-2 md:px-4 md:py-0 md:h-14">
      <div className="flex flex-col gap-2 md:h-full md:flex-row md:items-center md:gap-3">
        {/* On phones: logo left, actions right, search on its own row below.
            On wider screens this wrapper "dissolves" (md:contents) so logo,
            search and actions sit in one row with the actions at the far right. */}
        <div className="flex items-center justify-between gap-2 md:contents">
          <div className="flex items-center gap-2 md:order-1">
            {mode === 'music' ? (
              // ChruPipe Music on phones: your profile circle opens the menu
              <button
                type="button"
                onClick={onToggleSidebar}
                className="md:hidden flex h-8 w-8 items-center justify-center rounded-full bg-red-600 text-sm font-semibold text-white"
                aria-label="Toggle sidebar"
                title={`Menu · signed in as ${user.username}`}
              >
                {user.username.trim().charAt(0).toUpperCase()}
              </button>
            ) : (
              <button
                type="button"
                onClick={onToggleSidebar}
                className="md:hidden p-2 rounded-lg hover:bg-neutral-800 transition-colors"
                aria-label="Toggle sidebar"
                title="Open menu"
              >
                <Menu size={20} className="text-neutral-300" />
              </button>
            )}

            {/* ChruPipe Music on computers: back and forward, left of the logo */}
            {mode === 'music' && <HistoryArrows />}

            {/* Logo: home on the videos side; in ChruPipe Music, just the logo,
                and it takes you back to the videos side */}
            {mode === 'music' ? (
              <button
                onClick={() => {
                  const store = useModeStore.getState()
                  const target = logoTarget(store, 'music')
                  navigate(target.path)
                  store.setMode(target.mode)
                }}
                className="shrink-0"
                aria-label={`${MODE_NAMES.music}: back to ${MODE_NAMES.videos} videos`}
                title={`Back to ${MODE_NAMES.videos} videos`}
              >
                <img src="/icon.svg" alt="" className="w-8 h-8" />
              </button>
            ) : (
              <button
                onClick={() => navigate(MODE_HOME[mode])}
                className="flex items-center gap-2 shrink-0"
                aria-label="Go home"
              >
                <img src="/icon.svg" alt="" className="w-8 h-8" />
                <span className="font-bold text-lg">{MODE_NAMES[mode]}</span>
              </button>
            )}
          </div>

          {/* Right actions */}
          <div className="flex items-center gap-1 shrink-0 md:order-3">
            <button
              onClick={toggleTheme}
              className="p-2 hover:bg-neutral-800 rounded-lg transition-colors"
              title="Toggle theme"
              aria-label="Toggle dark/light mode"
            >
              {theme === 'dark'
                ? <Sun  size={20} className="text-neutral-400" />
                : <Moon size={20} className="text-neutral-400" />
              }
            </button>

            {/* Signed-in profile → account settings (Music on computers: its menu) */}
            {mode === 'music' && <ProfileMenu username={user.username} />}
            {mode === 'videos' && <button
              onClick={() => navigate('/settings#account')}
              className={clsx('ml-1 flex h-8 w-8 items-center',
                'justify-center rounded-full bg-neutral-700 text-sm font-semibold text-neutral-100 hover:bg-neutral-600')}
              title={`Signed in as ${user.username}`}
              aria-label={`Account: ${user.username}`}
            >
              {user.username.trim().charAt(0).toUpperCase()}
            </button>}
          </div>
        </div>

        {mode === 'music' && <MusicSearchBox />}

        {/* Service selector + search bar (videos only) */}
        {mode === 'videos' && <form onSubmit={handleSearch} className="flex w-full gap-2 md:order-2 md:flex-1 md:max-w-2xl md:mx-auto">
          <div className="w-36 md:w-auto md:min-w-[150px] shrink-0">
            <ServiceSelector value={service} onChange={setService} className="h-10 md:h-auto" />
          </div>

          <div className="relative flex-1 min-w-0">
            <input
              type="text"
              value={query}
              onChange={e => {
                setQuery(e.target.value)
                setShowSearchHistory(true)
              }}
              onFocus={() => setShowSearchHistory(true)}
              onBlur={() => setTimeout(() => setShowSearchHistory(false), 150)}
              placeholder={`Search ${service === 'youtube' ? 'YouTube' : service}...`}
              className="input pr-12 h-10 md:h-auto"
              aria-label="Search"
            />
            {showSearchHistory && matchingSearches.length > 0 && (
              <div className="absolute left-0 right-0 top-full mt-2 z-50 bg-neutral-900 border border-neutral-700 rounded-lg shadow-xl overflow-hidden">
                <p className="px-3 py-2 text-xs text-neutral-500 uppercase tracking-wide">
                  Recent searches
                </p>
                {matchingSearches.map(search => (
                  <div key={search} className="flex items-center gap-2 px-3 py-2 hover:bg-neutral-800">
                    <button
                      type="button"
                      onMouseDown={event => event.preventDefault()}
                      onClick={() => submitSearch(search)}
                      className="flex items-center gap-2 min-w-0 flex-1 text-left text-sm text-neutral-300 hover:text-primary"
                    >
                      <Clock3 size={14} className="shrink-0 text-neutral-500" />
                      <span className="truncate">{search}</span>
                    </button>
                    <button
                      type="button"
                      onMouseDown={event => event.preventDefault()}
                      onClick={() => removeRecentSearch(search)}
                      className="p-1 text-neutral-500 hover:text-primary rounded"
                      aria-label={`Remove ${search} from recent searches`}
                      title="Remove search"
                    >
                      <X size={14} />
                    </button>
                  </div>
                ))}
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
