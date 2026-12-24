/**
 * Sidebar.tsx
 *
 * Left navigation sidebar. Highlights the active route automatically.
 * It shows only the pages of the side chosen with the Videos | Music
 * switch in the top bar.
 * On phones it slides in from the profile circle and also holds the account
 * menu (AccountMenuItems).
 */

import { useEffect, useRef } from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'
import { Home, Flame, SquarePlay, UsersRound, Clock, History, ListVideo, Heart, Library, MonitorSmartphone, Search, Users } from 'lucide-react'
import clsx from 'clsx'
import { useAuth } from '../auth/AuthGate'
import AccountMenuItems from './AccountMenuItems'
import { MENU_BUTTON_ID } from './Navbar'
import { hasTabs } from '../../mode/sides'
import { MODE_HOME, MODE_NAMES, useModeStore } from '../../mode/appMode'
import LibraryPanel from '../../music/desktop/LibraryPanel'

export const videoNavItems = [
  { to: '/',              icon: Home,       label: 'Home'          },
  { to: '/popular',       icon: Flame,      label: 'Popular'       },
  { to: '/feed',          icon: SquarePlay, label: 'Subscriptions' },
  { to: '/subscriptions', icon: UsersRound, label: 'Channels'      },
  { to: '/watchlist',     icon: Clock,      label: 'Watch later'   },
  { to: '/history',       icon: History,    label: 'History'       },
  { to: '/library',       icon: ListVideo,  label: 'Playlists'     },
  { to: '/offline',       icon: MonitorSmartphone, label: 'On this device' },
]

export const musicNavItems = [
  { to: '/music',         icon: Home,       label: 'Home'          },
  { to: '/music/search',  icon: Search,     label: 'Search'        },
  { to: '/music/liked',   icon: Heart,      label: 'Liked songs'   },
  { to: '/music/library', icon: Library,    label: 'Library'       },
  { to: '/offline',       icon: MonitorSmartphone, label: 'On this device' },
]

export const archiveNavItems = [
  { to: '/archive',           icon: Home,    label: 'Home'      },
  { to: '/archive/search',    icon: Search,  label: 'Search'    },
  { to: '/archive/library',   icon: Library, label: 'Library'   },
  { to: '/archive/streamers', icon: Users,   label: 'Streamers' },
]

/** Links that light up only on their exact page (not on pages below them) */
const EXACT = new Set(['/', '/music', '/archive'])

interface SidebarProps {
  isOpen: boolean
  onClose: () => void
}

export default function Sidebar({ isOpen, onClose }: SidebarProps) {
  // Server downloads (/downloads) are no longer in the menu: "On this device"
  // replaced them; older ones are reached from that page
  const mode = useModeStore(s => s.mode)
  const { user } = useAuth()
  const items = mode === 'music' ? musicNavItems : mode === 'archive' ? archiveNavItems : videoNavItems

  // The phone menu closes on Escape and on going elsewhere (Back included),
  // and hands the focus back to the circle that opened it
  const { pathname } = useLocation()
  useEffect(() => { onClose() }, [pathname])
  const wasOpen = useRef(isOpen)
  useEffect(() => {
    if (wasOpen.current && !isOpen) document.getElementById(MENU_BUTTON_ID)?.focus()
    wasOpen.current = isOpen
    if (!isOpen) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [isOpen])

  const navLinkClassName = ({ isActive }: { isActive: boolean }) =>
    clsx(
      'flex min-h-11 md:min-h-0 items-center gap-3 px-4 py-2.5 mx-2 rounded-lg',
      'text-sm font-medium transition-colors duration-150',
      isActive
        ? 'bg-red-600 text-white'
        : 'text-neutral-400 hover:bg-neutral-800 hover:text-primary'
    )

  return (
    <>
      {/* Computers, ChruPipe Music: Your Library instead of the menu */}
      {mode === 'music' ? <LibraryPanel /> : <aside className="w-56 shrink-0 bg-neutral-900 border-r border-neutral-800
                        flex-col py-4 overflow-y-auto overscroll-y-contain hidden md:flex">
        {/* Settings and the rest are in the profile circle's menu (top right) */}
        {/* Main navigation items */}
        <nav className="flex-1">
          {items.map(({ to, icon: Icon, label }) => (
            <NavLink
              key={to}
              to={to}
              end={EXACT.has(to)}
              className={navLinkClassName}
            >
              <Icon size={18} />
              {label}
            </NavLink>
          ))}
        </nav>

      </aside>}

      <div
        className={clsx(
          'fixed inset-0 z-40 bg-black/60 transition-opacity md:hidden',
          isOpen ? 'opacity-100' : 'pointer-events-none opacity-0'
        )}
        onClick={onClose}
      />

      <aside
        className={clsx(
          'fixed inset-y-0 left-0 z-50 w-72 bg-neutral-900 border-r border-neutral-800',
          'transform transition-[transform,visibility] duration-200 ease-in-out md:hidden',
          isOpen ? 'translate-x-0' : 'invisible -translate-x-full'
        )}
        aria-label="Sidebar navigation"
      >
        <div className="flex flex-col h-full pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] overflow-y-auto overscroll-y-contain">
          {/* Phones: the logo and name live here, not in the top bar */}
          <Link to={MODE_HOME[mode]} onClick={onClose} title={`${MODE_NAMES[mode]} home`}
            className="mx-3 mb-3 flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-neutral-800">
            <img src="/icon.svg" alt="" className="h-9 w-9" />
            <span className="text-xl font-bold tracking-tight">StaveCast</span>
          </Link>
          <p className="truncate px-6 pb-2 text-sm text-neutral-400">Signed in as <span className="text-primary">{user.username}</span></p>
          <nav className="flex-1">
            {/* "On this device" is in the shared part below */}
            {/* Sides with a tab bar reach their pages from there */}
            {(hasTabs(mode) ? [] : items.filter(item => item.to !== '/offline')).map(({ to, icon: Icon, label }) => (
              <NavLink
                key={to}
                to={to}
                end={EXACT.has(to)}
                onClick={onClose}
                className={navLinkClassName}
              >
                <Icon size={18} />
                {label}
              </NavLink>
            ))}
          </nav>

          <div className="border-t border-neutral-800 pt-2 mt-2">
            <AccountMenuItems onNavigate={onClose} />
          </div>
        </div>
      </aside>
    </>
  )
}
