/**
 * Sidebar.tsx
 *
 * Left navigation sidebar. Highlights the active route automatically.
 * Hidden on mobile (< md breakpoint) — mobile nav can be added later.
 */

import { NavLink } from 'react-router-dom'
import {
  Home, Flame, SquarePlay, UsersRound, Clock,
  History, ListVideo, Download, Settings,
} from 'lucide-react'
import clsx from 'clsx'
import { useAuth } from '../auth/AuthGate'
import { versionLabel } from '../../version'

const navItems = [
  { to: '/',              icon: Home,       label: 'Home'          },
  { to: '/popular',       icon: Flame,      label: 'Popular'       },
  { to: '/feed',          icon: SquarePlay, label: 'Subscriptions' },
  { to: '/subscriptions', icon: UsersRound, label: 'Channels'      },
  { to: '/watchlist',     icon: Clock,      label: 'Watch later'   },
  { to: '/history',       icon: History,    label: 'History'       },
  { to: '/library',       icon: ListVideo,  label: 'Playlists'     },
  { to: '/downloads',     icon: Download,   label: 'Downloads'     },
]

interface SidebarProps {
  isOpen: boolean
  onClose: () => void
}

export default function Sidebar({ isOpen, onClose }: SidebarProps) {
  const { user } = useAuth()
  // Downloads only shows for profiles allowed to download
  const items = navItems.filter(item => item.to !== '/downloads' || user.canDownload)

  const navLinkClassName = ({ isActive }: { isActive: boolean }) =>
    clsx(
      'flex items-center gap-3 px-4 py-2.5 mx-2 rounded-lg',
      'text-sm font-medium transition-colors duration-150',
      isActive
        ? 'bg-red-600 text-white'
        : 'text-neutral-400 hover:bg-neutral-800 hover:text-primary'
    )

  return (
    <>
      <aside className="w-56 shrink-0 bg-neutral-900 border-r border-neutral-800
                        flex-col py-4 overflow-y-auto hidden md:flex">

        {/* Main navigation items */}
        <nav className="flex-1">
          {items.map(({ to, icon: Icon, label }) => (
            <NavLink
              key={to}
              to={to}
              end={to === '/'}
              className={navLinkClassName}
            >
              <Icon size={18} />
              {label}
            </NavLink>
          ))}
        </nav>

        {/* Settings at the bottom, separated */}
        <div className="border-t border-neutral-800 pt-2 mt-2">
          <NavLink
            to="/settings"
            className={navLinkClassName}
          >
            <Settings size={18} />
            Settings
          </NavLink>
          <p className="px-6 pt-2 text-xs text-neutral-500 font-mono" title={`ChruPipe ${versionLabel}`}>
            {versionLabel}
          </p>
        </div>
      </aside>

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
          'transform transition-transform duration-200 ease-in-out md:hidden',
          isOpen ? 'translate-x-0' : '-translate-x-full'
        )}
        aria-label="Sidebar navigation"
      >
        <div className="flex flex-col h-full py-4 overflow-y-auto">
          <nav className="flex-1">
            {items.map(({ to, icon: Icon, label }) => (
              <NavLink
                key={to}
                to={to}
                end={to === '/'}
                onClick={onClose}
                className={navLinkClassName}
              >
                <Icon size={18} />
                {label}
              </NavLink>
            ))}
          </nav>

          <div className="border-t border-neutral-800 pt-2 mt-2">
            <NavLink
              to="/settings"
              onClick={onClose}
              className={navLinkClassName}
            >
              <Settings size={18} />
              Settings
            </NavLink>
            <p className="px-6 pt-2 text-xs text-neutral-500 font-mono" title={`ChruPipe ${versionLabel}`}>
              {versionLabel}
            </p>
          </div>
        </div>
      </aside>
    </>
  )
}
