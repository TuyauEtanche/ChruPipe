/**
 * /admin: server-wide settings, for admins only. The backend enforces this too
 * (403); here a non-admin is sent to Settings before any admin page mounts.
 */
import { Navigate, NavLink, useParams } from 'react-router-dom'
import clsx from 'clsx'
import { useAuth } from '../components/auth/AuthGate'
import { ADMIN_TABS, adminPath, adminRedirect, type AdminTab } from './admin/routes'
import ProfilesPage from './admin/ProfilesPage'
import ServerPage from './admin/ServerPage'
import StatusPage from './admin/StatusPage'

const PAGES: Record<AdminTab, () => JSX.Element> = { profiles: ProfilesPage, server: ServerPage, status: StatusPage, movies: MoviesAdmin }

/** The add-ons for everyone are managed on the same page as your own */
function MoviesAdmin() {
  return <Navigate to="/settings/movies" replace />
}

export default function Admin() {
  const { user } = useAuth()
  const slug = (useParams()['*'] ?? '').replace(/\/$/, '')

  const redirect = adminRedirect(slug, user.isAdmin)
  if (redirect) return <Navigate to={redirect} replace />

  const Page = PAGES[slug as AdminTab]
  return (
    <div className="p-6 mx-auto w-full max-w-4xl space-y-6">
      <header>
        <h1 className="text-2xl font-bold">Admin</h1>
        <p className="text-sm text-neutral-400 mt-1">Applies to everyone using this server.</p>
      </header>
      <nav aria-label="Admin sections" className="flex gap-1 overflow-x-auto border-b border-neutral-800">
        {ADMIN_TABS.map(({ id, name }) => (
          <NavLink key={id} to={adminPath(id)} replace
            className={({ isActive }) => clsx('-mb-px whitespace-nowrap border-b-2 px-2.5 py-2 text-sm font-medium sm:px-4',
              isActive ? 'border-red-500 text-primary' : 'border-transparent text-neutral-400 hover:text-primary')}>
            {name}
          </NavLink>
        ))}
      </nav>
      <Page />
    </div>
  )
}
