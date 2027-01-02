/**
 * The sides of the app, in the order the top switch shows them. Videos and
 * Music are always there; an optional side is one a profile turns on in
 * Settings > Content. The server keeps its own list of the optional ids.
 */
import { Archive, Clapperboard, Home, Library, MonitorPlay, Music, Plus, Search, SquarePlay, Users, type LucideIcon } from 'lucide-react'
import type { UserModel } from '../types'
import { MUSIC_TAB_PATHS, musicTabFor } from '../features/music/tabs'
import type { AppMode } from './appMode'

/** One tab of the bar at the bottom of phones */
export type Tab = { id: string; label: string; icon: LucideIcon } & (
  /** Goes to `path`; `lit` says which pages light it up */
  | { path: string; lit: (pathname: string) => boolean; action?: never }
  /** Does something on the spot instead (Music's Create sheet) */
  | { action: 'create'; path?: never; lit?: never }
)

const under = (...bases: string[]) => (pathname: string) =>
  bases.some(base => pathname === base || pathname.startsWith(base + '/'))

const VIDEO_TABS: Tab[] = [
  { id: 'home', label: 'Home', icon: Home, path: '/', lit: p => p === '/' || p === '/popular' },
  { id: 'search', label: 'Search', icon: Search, path: '/search', lit: under('/search') },
  {
    id: 'library', label: 'Library', icon: Library, path: '/library',
    lit: under('/library', '/watchlist', '/history', '/subscriptions', '/playlist', '/youtube-playlist', '/offline', '/downloads'),
  },
  { id: 'subscriptions', label: 'Subscriptions', icon: SquarePlay, path: '/feed', lit: under('/feed') },
]

const musicTab = (id: 'home' | 'search' | 'library', label: string, icon: LucideIcon): Tab =>
  ({ id, label, icon, path: MUSIC_TAB_PATHS[id], lit: p => musicTabFor(p) === id })

const MUSIC_TABS: Tab[] = [
  musicTab('home', 'Home', Home),
  musicTab('search', 'Search', Search),
  musicTab('library', 'Your Library', Library),
  { id: 'create', label: 'Create', icon: Plus, action: 'create' },
]

/** The Archive's own pages; no streamer may have one of these as its id */
export const ARCHIVE_PAGES = ['search', 'library', 'streamers']

/** A streamer's page: one step under /archive that isn't one of the Archive's own pages */
const streamerPage = (pathname: string) => {
  const id = /^\/archive\/([^/]+)$/.exec(pathname)?.[1]
  return !!id && !ARCHIVE_PAGES.includes(id)
}

const ARCHIVE_TABS: Tab[] = [
  { id: 'home', label: 'Home', icon: Home, path: '/archive', lit: p => p === '/archive' },
  { id: 'search', label: 'Search', icon: Search, path: '/archive/search', lit: under('/archive/search') },
  { id: 'library', label: 'Library', icon: Library, path: '/archive/library', lit: under('/archive/library') },
  {
    id: 'streamers', label: 'Streamers', icon: Users, path: '/archive/streamers',
    lit: p => under('/archive/streamers')(p) || streamerPage(p),
  },
]

const MOVIES_TABS: Tab[] = [
  { id: 'home', label: 'Home', icon: Home, path: '/movies', lit: p => p === '/movies' || under('/movies/title')(p) },
  { id: 'search', label: 'Search', icon: Search, path: '/movies/search', lit: under('/movies/search') },
  { id: 'library', label: 'Library', icon: Library, path: '/movies/library', lit: under('/movies/library') },
]

export interface Side {
  id: AppMode
  /** Short name, in the switch and in Settings */
  label: string
  /** Full name, in titles */
  name: string
  icon: LucideIcon
  /** Where the side starts */
  home: string
  /** Pages under this path belong to the side; '/' takes every page no other side claims */
  basePath: string
  optional: boolean
  /** The bar at the bottom on phones; a side without one keeps its pages in the menu */
  tabs: Tab[]
  /** Where this side's search for these words is, when it has one */
  search?: (query: string) => string
  /** What an optional side is, shown beside its switch */
  description?: string
}

export const SIDES: Side[] = [
  { id: 'videos', label: 'Videos', name: 'StaveCast', icon: MonitorPlay, home: '/', basePath: '/', optional: false,
    tabs: VIDEO_TABS, search: q => `/search?q=${encodeURIComponent(q)}&service=youtube` },
  { id: 'music', label: 'Music', name: 'StaveCast Music', icon: Music, home: '/music', basePath: '/music', optional: false,
    tabs: MUSIC_TABS, search: q => `/music/search?q=${encodeURIComponent(q)}` },
  {
    id: 'archive', label: 'Archive', name: 'StaveCast Archive', icon: Archive, home: '/archive', basePath: '/archive',
    optional: true, description: 'Recordings of past streams, kept by streamer archives', tabs: ARCHIVE_TABS,
    search: q => `/archive/search?q=${encodeURIComponent(q)}`,
  },
  {
    id: 'movies', label: 'Movies & TV', name: 'StaveCast Movies & TV', icon: Clapperboard, home: '/movies', basePath: '/movies',
    optional: true, description: 'Films and shows from add-ons', tabs: MOVIES_TABS,
    search: q => `/movies/search?q=${encodeURIComponent(q)}`,
  },
]

/** Whether the side has the bottom bar on phones */
export const hasTabs = (mode: AppMode) => !!SIDES.find(side => side.id === mode)?.tabs.length

/** The sides this profile sees. The profile remembered for offline mode may predate the field. */
export function enabledSides(user: Pick<UserModel, 'enabledSides'>): Side[] {
  const on = user.enabledSides ?? []
  return SIDES.filter(side => !side.optional || on.includes(side.id))
}
