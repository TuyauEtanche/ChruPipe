/**
 * Settings.tsx
 *
 * /settings and /settings/:category. On phones the category list and a category
 * page are separate screens; from `md` up they sit side by side. One file per
 * category is in ./settings/.
 */
import { useEffect, useRef, useState, type ReactElement } from 'react'
import { Link, Navigate, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import clsx from 'clsx'
import { useAuth } from '../components/auth/AuthGate'
import { useMediaQuery } from '../hooks/useMediaQuery'
import { categoryPath, settingsRedirect, categoriesFor, type CategoryId } from './settings/categories'
import { useSummaries } from './settings/summaries'
import type { ShowToast, ToastKind } from './settings/toast'
import AccountSettingsPage from './settings/AccountSettingsPage'
import AppearanceSettings from './settings/AppearanceSettings'
import PlaybackSettings from './settings/PlaybackSettings'
import MusicSettings from './settings/MusicSettings'
import ContentSettings from './settings/ContentSettings'
import SponsorBlockSettings from './settings/SponsorBlockSettings'
import RemoteSettings from './settings/RemoteSettings'
import PrivacySettings from './settings/PrivacySettings'
import AboutSettings from './settings/AboutSettings'
import AddonsSettings from '../features/movies/AddonsSettings'
import { useSides } from '../mode/useSides'

const PAGES: Record<CategoryId, (p: { showToast: ShowToast }) => ReactElement> = {
  account: AccountSettingsPage,
  appearance: AppearanceSettings,
  playback: PlaybackSettings,
  music: MusicSettings,
  movies: AddonsSettings,
  content: ContentSettings,
  sponsorblock: SponsorBlockSettings,
  remote: RemoteSettings,
  privacy: PrivacySettings,
  about: AboutSettings,
}

export default function Settings() {
  // Kept here so an export or import message still shows after changing page
  const [toast, setToast] = useState<{ message: string; kind: ToastKind } | null>(null)

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), 5000)
    return () => window.clearTimeout(timer)
  }, [toast])

  const showToast: ShowToast = (message, kind = 'success') => setToast({ message, kind })

  return (
    <div className="p-6 mx-auto w-full max-w-6xl space-y-6">
      {toast && (
        <div role="status" className={`flex items-center justify-between rounded-lg border px-3 py-2 text-sm shadow-sm ${toast.kind === 'success' ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-300'}`}>
          <span>{toast.message}</span>
          <button type="button" className="ml-4 font-bold opacity-80 hover:opacity-100" onClick={() => setToast(null)} aria-label="Close notification">×</button>
        </div>
      )}
      <Routes>
        <Route index element={<SettingsView showToast={showToast} />} />
        <Route path=":category/*" element={<SettingsView showToast={showToast} />} />
      </Routes>
    </div>
  )
}

function SettingsView({ showToast }: { showToast: ShowToast }) {
  const params = useParams()
  // Anything deeper than /settings/:category is unknown too
  const slug = params['*'] ? `${params.category}/${params['*']}` : params.category ?? ''
  const { hash, state } = useLocation()
  const navigate = useNavigate()
  const { user } = useAuth()
  const wide = useMediaQuery('(min-width: 768px)')
  const top = useRef<HTMLDivElement>(null)

  // A new page starts at its top (links to a part of a page scroll there themselves)
  useEffect(() => {
    if (!hash) top.current?.closest('main')?.scrollTo(0, 0)
  }, [slug, hash])

  const moviesOn = useSides().some(side => side.id === 'movies')

  const redirect = settingsRedirect(slug, hash, wide, user.isAdmin)
  if (redirect) return <Navigate to={redirect} replace />

  const category = categoriesFor(moviesOn, user.isAdmin).find(c => c.id === slug)
  if (slug === 'movies' && !category) return <Navigate to="/settings" replace />
  const Page = category && PAGES[category.id]

  return (
    <div ref={top}>
      {(wide || !category) && <h1 className="text-2xl font-bold mb-6">Settings</h1>}
      <div className={clsx(wide && 'grid grid-cols-[13rem_minmax(0,1fr)] lg:grid-cols-[16rem_minmax(0,1fr)] gap-6 lg:gap-8 items-start')}>
        {(wide || !category) && <CategoryList selected={category?.id} wide={wide} />}
        {category && Page && (
          <div className="min-w-0 max-w-3xl space-y-6">
            {!wide && (
              <Link to="/settings"
                // Came from the list: go back to it, so the browser's back button doesn't return here
                onClick={e => { if (state?.fromList) { e.preventDefault(); navigate(-1) } }}
                className="-ml-1 inline-flex items-center gap-1 py-1 text-sm text-neutral-400 hover:text-primary">
                <ChevronLeft size={18} /> Settings
              </Link>
            )}
            <header>
              <h2 className="text-xl font-bold">{category.name}</h2>
              {category.note && <p className="text-sm text-neutral-400 mt-1">{category.note}</p>}
            </header>
            <Page showToast={showToast} />
          </div>
        )}
      </div>
    </div>
  )
}

function CategoryList({ selected, wide }: { selected?: CategoryId; wide: boolean }) {
  const summaries = useSummaries()
  const { user } = useAuth()
  const moviesOn = useSides().some(side => side.id === 'movies')
  // The list scrolls by itself on short screens (a phone on its side), so every category stays in reach
  return (
    <nav aria-label="Settings categories" className={clsx(wide && 'sticky top-6 max-h-[calc(100dvh-12rem)] overflow-y-auto overscroll-y-contain')}>
      <ul className={clsx(wide ? 'space-y-1' : 'overflow-hidden rounded-xl bg-neutral-900 divide-y divide-neutral-800')}>
        {categoriesFor(moviesOn, user.isAdmin).map(({ id, name, icon: Icon }) => (
          <li key={id}>
            <Link
              to={categoryPath(id)}
              // Side by side, switching category is not a new step to go "back" through
              replace={wide}
              state={wide ? undefined : { fromList: true }}
              aria-current={id === selected ? 'page' : undefined}
              className={clsx('flex items-center gap-3 px-3 py-3', wide && 'rounded-lg hover:bg-neutral-800', id === selected && 'bg-neutral-800')}
            >
              <Icon size={18} className="shrink-0 text-neutral-400" />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium">{name}</span>
                <span className="block truncate text-xs text-neutral-400">{summaries[id]}</span>
              </span>
              {!wide && <ChevronRight size={16} className="shrink-0 text-neutral-500" />}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  )
}
