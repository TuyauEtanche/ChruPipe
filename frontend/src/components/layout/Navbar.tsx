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

import { useEffect, useMemo, useRef, useState } from 'react'
import { useAuth } from '../auth/AuthGate'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Search, Sun, Moon, Menu, Clock3, X } from 'lucide-react'
import { extractorApi } from '../../api/client'
import { buildEntries, createSuggester, IDLE, moveActive, type SuggestState } from './searchSuggest'
import { useAppStore } from '../../store/useAppStore'
import ServiceSelector from '../common/ServiceSelector'
import { MODE_HOME, MODE_NAMES, useModeStore } from '../../mode/appMode'
import ModeSwitch from '../../mode/ModeSwitch'
import { HistoryArrows, MusicSearchBox } from '../../music/desktop/TopBarParts'
import ProfileMenu from './ProfileMenu'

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

  // Suggestions from the backend: debounced, stale answers dropped (see searchSuggest.ts)
  const [suggest, setSuggest] = useState<SuggestState>(IDLE)
  const [active, setActive] = useState(-1)
  const suggester = useRef<ReturnType<typeof createSuggester> | null>(null)
  useEffect(() => {
    const s = createSuggester({
      fetch: (q, svc, signal) => extractorApi.suggestions(q, svc, signal),
      onChange: setSuggest,
    })
    suggester.current = s
    return () => s.cancel()
  }, [])
  useEffect(() => {
    // Closing the list keeps the last answer, so reopening it is instant
    if (mode !== 'videos') suggester.current?.cancel()
    else if (showSearchHistory) suggester.current?.update(query, service)
  }, [query, service, showSearchHistory, mode])

  const recentShown = query.trim() ? matchingSearches.slice(0, 4) : matchingSearches
  const entries = useMemo(
    () => buildEntries(recentShown, suggest.items),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [recentShown.join('\u0000'), suggest.items],
  )
  const hasQuery = query.trim().length >= 2
  const showDropdown = showSearchHistory && (entries.length > 0 || (hasQuery && suggest.status !== 'idle'))
  useEffect(() => setActive(-1), [entries.length, query, showSearchHistory])

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      if (showSearchHistory) { e.preventDefault(); setShowSearchHistory(false) }
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!showSearchHistory) { setShowSearchHistory(true); return }
      if (entries.length) { e.preventDefault(); setActive(a => moveActive(a, entries.length, e.key as 'ArrowDown' | 'ArrowUp')) }
    } else if (e.key === 'Enter' && showSearchHistory && active >= 0 && entries[active]) {
      e.preventDefault()
      submitSearch(entries[active].text)
    }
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
            {mode === 'music' ? (
              // ChruPipe Music on phones: your profile circle opens the menu
              <button
                type="button"
                onClick={onToggleSidebar}
                className="md:hidden flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-red-600 text-sm font-semibold text-white"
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

          {/* Right actions */}
          <div className="flex items-center gap-1 shrink-0 md:order-3 md:ml-auto">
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

            {/* Profile circle: Settings and version, the same on both sides */}
            {/* Phones on the Music side open the menu from the profile circle at the left */}
            <ProfileMenu username={user.username} phone={mode !== 'music'} />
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
              onKeyDown={onKeyDown}
              role="combobox"
              aria-expanded={showDropdown}
              aria-controls="video-search-list"
              aria-autocomplete="list"
              aria-activedescendant={active >= 0 ? `video-search-opt-${active}` : undefined}
              autoComplete="off"
              onBlur={() => setTimeout(() => setShowSearchHistory(false), 150)}
              placeholder={`Search ${service === 'youtube' ? 'YouTube' : service}...`}
              className="input pr-12 h-10 md:h-auto"
              aria-label="Search"
            />
            {showDropdown && (
              <div id="video-search-list" role="listbox" aria-label="Search suggestions"
                   className="absolute left-0 right-0 top-full mt-2 z-50 bg-neutral-900 border border-neutral-700 rounded-lg shadow-xl overflow-hidden max-h-[70vh] overflow-y-auto overscroll-y-contain">
                {entries.map((entry, i) => (
                  <div
                    key={`${entry.kind}:${entry.text}`}
                    id={`video-search-opt-${i}`}
                    role="option"
                    aria-selected={i === active}
                    className={`flex items-center gap-2 px-3 py-2 ${i === active ? 'bg-neutral-800' : 'hover:bg-neutral-800'}`}
                  >
                    <button
                      type="button"
                      tabIndex={-1}
                      onMouseDown={event => event.preventDefault()}
                      onClick={() => submitSearch(entry.text)}
                      className="flex items-center gap-2 min-w-0 flex-1 text-left text-sm text-neutral-300 hover:text-primary py-0.5"
                    >
                      {entry.kind === 'recent'
                        ? <Clock3 size={14} className="shrink-0 text-neutral-500" aria-label="Recent search" />
                        : <Search size={14} className="shrink-0 text-neutral-500" aria-hidden="true" />}
                      <span className="truncate">{entry.text}</span>
                    </button>
                    {entry.kind === 'recent' && (
                      <button
                        type="button"
                        tabIndex={-1}
                        onMouseDown={event => event.preventDefault()}
                        onClick={() => removeRecentSearch(entry.text)}
                        className="p-2 -m-1 text-neutral-500 hover:text-primary rounded"
                        aria-label={`Remove ${entry.text} from recent searches`}
                        title="Remove search"
                      >
                        <X size={14} />
                      </button>
                    )}
                  </div>
                ))}
                {hasQuery && suggest.status === 'loading' && suggest.items.length === 0 && (
                  <p className="px-3 py-2 text-xs text-neutral-500" role="status">Loading suggestions…</p>
                )}
                {hasQuery && suggest.status === 'error' && (
                  <p className="px-3 py-2 text-xs text-neutral-500" role="status">Suggestions unavailable. Press Enter to search.</p>
                )}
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
