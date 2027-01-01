import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import Sidebar from './Sidebar'
import AccountMenuItems from './AccountMenuItems'
import { videoLibraryItems } from '../../features/video/library/videoLibrary'
import HomeChips from '../../features/video/home/HomeChips'
import { SIDES } from '../../mode/sides'
import type { AppMode } from '../../mode/appMode'

// Static rendering only ever sees a store's first state
const prefs = vi.hoisted(() => ({ theme: 'dark', toggleTheme: () => {} }))
vi.mock('../../store/useAppStore', () => ({ useAppStore: (select: (s: object) => unknown) => select(prefs) }))
const auth = vi.hoisted(() => ({ isAdmin: false, stremioUrl: null as string | null }))
vi.mock('../auth/AuthGate', () => ({ useAuth: () => ({ user: { id: 1, username: 'sam', isAdmin: auth.isAdmin }, stremioUrl: auth.stremioUrl }) }))
vi.mock('../../features/music/desktop/LibraryPanel', () => ({ default: () => null }))
const screen = vi.hoisted(() => ({ wide: false }))
vi.mock('../../hooks/useMediaQuery', () => ({ useMediaQuery: () => screen.wide }))
vi.mock('../../features/video/library/VideoPanel', () => ({ default: () => <p>video panel</p> }))
vi.mock('../../features/archive/ArchivePanel', () => ({ default: () => null }))
const side = vi.hoisted(() => ({ mode: 'videos' }))
vi.mock('../../mode/appMode', async original => ({
  ...await original<typeof import('../../mode/appMode')>(),
  useModeStore: (select: (s: { mode: string }) => unknown) => select(side),
}))

beforeEach(() => { auth.isAdmin = false; auth.stremioUrl = null })

const render = (node: JSX.Element) => renderToStaticMarkup(<MemoryRouter>{node}</MemoryRouter>)
/** The sliding menu on phones: the second <aside> (the first is the computer's page menu) */
const drawer = (mode: AppMode) => {
  side.mode = mode
  const html = render(<Sidebar isOpen onClose={() => {}} />)
  return html.slice(html.indexOf('aria-label="Sidebar navigation"'))
}
const shared = () => render(<AccountMenuItems onNavigate={() => {}} />)

/** Every page the app's menus have ever listed: each must stay reachable */
const pages = (...paths: string[]) => paths.map(to => ({ to }))
const PAGES = {
  videos: pages('/', '/popular', '/feed', '/subscriptions', '/watchlist', '/history', '/library', '/offline'),
  music: pages('/music', '/music/search', '/music/liked', '/music/library', '/offline'),
  archive: pages('/archive', '/archive/search', '/archive/library', '/archive/streamers'),
}

describe('the account menu', () => {
  it.each(Object.keys(PAGES) as (keyof typeof PAGES)[])('on phones, %s: who you are, then the shared part', mode => {
    const html = drawer(mode)
    expect(html).toContain('Signed in as')
    // Once, in the shared part
    expect(html.match(/href="\/offline"/g)).toHaveLength(1)
    expect(html).toContain('href="/settings"')
    expect(html).toContain('theme')
    expect(html).toContain('check for a new version')
  })

  it('has no page list on phones: the tabs reach those pages', () => {
    expect(drawer('archive')).not.toContain('href="/archive/')
    // ("/" is also the logo's link)
    for (const { to } of PAGES.videos.filter(i => i.to !== '/offline' && i.to !== '/')) expect(drawer('videos')).not.toContain(`href="${to}"`)
    expect(drawer('music')).not.toContain('href="/music/')
  })

  it('every page of the old lists is still reachable on a phone', () => {
    const tabs = SIDES.flatMap(side => side.tabs.map(tab => tab.path))
    const chips = render(<HomeChips selected="all" />)
    const reachable = (to: string, mode: AppMode) => tabs.includes(to) || chips.includes(`href="${to}"`)
      || videoLibraryItems({ playlists: [], channels: [] }, 'all').some(item => item.to === to) || drawer(mode).includes(`href="${to}"`)
      // "Manage channels" on the Library page (library.test.tsx)
      || to === '/subscriptions'
      // Liked songs is inside Your Library
      || to === '/music/liked'
    for (const mode of Object.keys(PAGES) as (keyof typeof PAGES)[]) {
      for (const { to } of PAGES[mode]) expect(reachable(to, mode), to).toBe(true)
    }
  })

  it('every row of the phone menu is at least 44 px to tap', () => {
    auth.isAdmin = true
    auth.stremioUrl = 'https://stremio.example:8600'
    for (const mode of Object.keys(PAGES) as (keyof typeof PAGES)[]) {
      const html = drawer(mode)
      // The logo link at the top is taller already (a 36 px picture plus padding)
      const rows = [...html.matchAll(/<(a|button)\b[^>]*>/g)].map(m => m[0]).filter(tag => !tag.includes(' home"'))
      expect(rows.length).toBeGreaterThanOrEqual(4)
      for (const row of rows) expect(row).toContain('min-h-11')
    }
  })

  it('shows Admin to admins only', () => {
    expect(shared()).not.toContain('href="/admin"')
    auth.isAdmin = true
    expect(shared()).toContain('href="/admin"')
  })

  it('links to Stremio in a new tab, only when the server has a copy', () => {
    expect(shared()).not.toContain('Stremio')
    auth.stremioUrl = 'https://stremio.example:8600'
    expect(shared()).toMatch(/<a href="https:\/\/stremio\.example:8600" target="_blank" rel="noopener noreferrer"/)
  })

  it('offers the other theme', () => {
    prefs.theme = 'dark'
    expect(shared()).toContain('Light theme')
    prefs.theme = 'light'
    expect(shared()).toContain('Dark theme')
  })

  it('mounts the library panel on computers only, so phones load nothing for it', () => {
    side.mode = 'videos'
    expect(render(<Sidebar isOpen={false} onClose={() => {}} />)).not.toContain('video panel')
    screen.wide = true
    expect(render(<Sidebar isOpen={false} onClose={() => {}} />)).toContain('video panel')
    screen.wide = false
  })

  it('is out of reach while closed', () => {
    side.mode = 'videos'
    expect(render(<Sidebar isOpen={false} onClose={() => {}} />)).toContain('invisible -translate-x-full')
  })
})
