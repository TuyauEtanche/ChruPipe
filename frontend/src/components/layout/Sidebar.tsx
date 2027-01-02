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
import { Link, useLocation } from 'react-router-dom'
import clsx from 'clsx'
import { useAuth } from '../auth/AuthGate'
import AccountMenuItems from './AccountMenuItems'
import { MENU_BUTTON_ID } from './Navbar'
import { MODE_HOME, MODE_NAMES, useModeStore } from '../../mode/appMode'
import LibraryPanel from '../../features/music/desktop/LibraryPanel'
import VideoPanel from '../../features/video/library/VideoPanel'
import { useMediaQuery } from '../../hooks/useMediaQuery'
import ArchivePanel from '../../features/archive/ArchivePanel'
import MoviesPanel from '../../features/movies/MoviesPanel'

const PANELS = { videos: VideoPanel, music: LibraryPanel, archive: ArchivePanel, movies: MoviesPanel }

interface SidebarProps {
  isOpen: boolean
  onClose: () => void
}

export default function Sidebar({ isOpen, onClose }: SidebarProps) {
  // Server downloads (/downloads) are no longer in the menu: "On this device"
  // replaced them; older ones are reached from that page
  const mode = useModeStore(s => s.mode)
  const { user } = useAuth()
  const Panel = PANELS[mode]
  // Not only hidden by CSS: a phone must not load the panel's lists on every page
  const wide = useMediaQuery('(min-width: 768px)')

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

  return (
    <>
      {/* Computers: this side's library. Phones have the tab bar. */}
      {wide && <Panel />}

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
          {/* Pages are reached from the tabs; this keeps your account at the bottom */}
          <div className="flex-1" />

          <div className="border-t border-neutral-800 pt-2 mt-2">
            <AccountMenuItems onNavigate={onClose} />
          </div>
        </div>
      </aside>
    </>
  )
}
