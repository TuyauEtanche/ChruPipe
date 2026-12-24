/** Phones: the pages behind the Videos Library tab, as a row at the top of each */
import { NavLink, Outlet } from 'react-router-dom'
import clsx from 'clsx'

export const LIBRARY_LINKS = [
  { to: '/library', label: 'Playlists' },
  { to: '/watchlist', label: 'Watch later' },
  { to: '/history', label: 'History' },
  { to: '/subscriptions', label: 'Channels' },
]

export default function LibraryLinks() {
  return (
    <>
      <nav aria-label="Library" className="flex gap-2 overflow-x-auto overscroll-x-contain px-6 pt-4 md:hidden">
        {LIBRARY_LINKS.map(({ to, label }) => (
          // NavLink marks the current one with aria-current="page"
          <NavLink key={to} to={to} className={({ isActive }) => clsx(
            'flex min-h-11 shrink-0 items-center rounded-full px-4 text-sm font-medium',
            isActive ? 'bg-red-600 text-white' : 'bg-neutral-800 text-neutral-400',
          )}>
            {label}
          </NavLink>
        ))}
      </nav>
      <Outlet />
    </>
  )
}
