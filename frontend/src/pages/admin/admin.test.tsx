import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactElement } from 'react'
import Admin from '../Admin'
import Sidebar from '../../components/layout/Sidebar'
import accountMenu from '../../components/layout/AccountMenuItems.tsx?raw'
import { modeForPath } from '../../mode/appMode'
import { adminRedirect } from './routes'
import { AddProfile, ManageProfile, RemoveConfirm } from './ProfileSheets'
import { gbToMb, removalConfirmed } from './profileUtils'
import { accessSaver } from './accessSaver'
import type { UserModel } from '../../types'

const auth = vi.hoisted(() => ({ isAdmin: true }))
vi.mock('../../components/auth/AuthGate', () => ({
  useAuth: () => ({ user: { id: 1, username: 'sam', isAdmin: auth.isAdmin }, signOut: () => {} }),
}))
vi.mock('../../features/music/desktop/LibraryPanel', () => ({ default: () => null }))
// The Music side menu (static rendering would otherwise see the store's first mode, videos)
vi.mock('../../mode/appMode', async original => ({
  ...await original<typeof import('../../mode/appMode')>(),
  useModeStore: (select: (s: { mode: string }) => unknown) => select({ mode: 'music' }),
}))

const profile = (id: number, username: string, patch: Partial<UserModel> = {}): UserModel =>
  ({ id, username, isAdmin: false, createdAt: '', canDownload: false, downloadQuotaMb: null, passwordChangeRequired: false, ...patch })
const PEOPLE = [profile(1, 'sam', { isAdmin: true }), profile(2, 'alex', { canDownload: true, downloadQuotaMb: 5120 })]

let client: QueryClient
beforeEach(() => {
  auth.isAdmin = true
  client = new QueryClient()
})
afterEach(() => vi.unstubAllGlobals())

const render = (element: ReactElement, path = '/') => renderToStaticMarkup(
  <QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}>{element}</MemoryRouter></QueryClientProvider>,
)
const page = (path: string) => render(<Routes><Route path="/admin/*" element={<Admin />} /></Routes>, path)

describe('admin addresses', () => {
  it('sends non-admins to Settings from every admin address', () => {
    for (const slug of ['', 'profiles', 'server', 'status', 'nope']) expect(adminRedirect(slug, false)).toBe('/settings')
  })
  it('opens Profiles first, and sends unknown pages to it', () => {
    expect(adminRedirect('', true)).toBe('/admin/profiles')
    expect(adminRedirect('nope', true)).toBe('/admin')
    expect(adminRedirect('server', true)).toBeNull()
  })
  it('keeps whichever mode you were in', () => {
    expect(modeForPath('/admin/profiles')).toBeNull()
  })
})

describe('non-admins', () => {
  it('get no admin page and start no admin query', () => {
    auth.isAdmin = false
    for (const path of ['/admin', '/admin/profiles', '/admin/server', '/admin/status']) expect(page(path)).toBe('')
    expect(client.getQueryCache().getAll()).toHaveLength(0)
  })
  it('have no Admin link in the phone menu', () => {
    auth.isAdmin = false
    const html = render(<Sidebar isOpen onClose={() => {}} />)
    expect(html).toContain('href="/settings"')
    expect(html).not.toContain('href="/admin"')
  })
})

describe('admins', () => {
  it('have an Admin link in the phone menu and the profile menu', () => {
    expect(render(<Sidebar isOpen onClose={() => {}} />)).toContain('href="/admin"')
    // The computer's menu is closed until tapped, so its guard is checked in the source
    expect(accountMenu).toMatch(/\{user\.isAdmin && \(\s*<Link to="\/admin"/)
  })
  it('see the two tabs with the open one marked', () => {
    const html = page('/admin/server')
    expect(html).toMatch(/aria-current="page"[^>]*href="\/admin\/server"/)
    expect(html).toContain('href="/admin/profiles"')
    expect(html).toContain('Trending country')
  })
  it('see loading, then profiles as cards on narrow screens', () => {
    expect(page('/admin/profiles')).toContain('Loading profiles')
    client.setQueryData(['users'], PEOPLE)
    const html = page('/admin/profiles')
    expect(html).not.toContain('<table')
    for (const text of ['sam', '(you)', 'Admin', 'alex', '5 GB', 'Add profile']) expect(html).toContain(text)
  })
  it('see a table on wide screens', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    client.setQueryData(['users'], PEOPLE)
    const html = page('/admin/profiles')
    expect(html).toContain('<table')
    expect(html).toContain('aria-label="Manage alex"')
  })
})

describe('profile sheets', () => {
  const manage = (user: UserModel) => render(<ManageProfile user={user} onChanged={() => {}} onRemoved={() => {}} />)

  it('offer only video downloads on your own profile', () => {
    const html = manage(PEOPLE[0])
    expect(html).toContain('Can download videos')
    expect(html).not.toContain('Reset password')
    expect(html).not.toContain('Remove profile')
  })
  it('offer password reset and removal on others', () => {
    const html = manage(PEOPLE[1])
    for (const text of ['value="5"', 'Reset password', 'Remove profile']) expect(html).toContain(text)
  })
  it('keep the remove button off until the name is typed exactly', () => {
    const html = render(<RemoveConfirm user={PEOPLE[1]} onRemoved={() => {}} onCancel={() => {}} />)
    expect(html).toMatch(/<button type="submit" disabled=""[^>]*>Remove profile/)
    expect(removalConfirmed('alex', 'alex')).toBe(true)
    for (const typed of ['', 'Alex', 'alex ', 'ale']) expect(removalConfirmed(typed, 'alex')).toBe(false)
  })
  it('adds profiles with downloads off and no saved password', () => {
    const html = render(<AddProfile onCreated={() => {}} />)
    expect(html).toContain('autoComplete="off"')
    expect(html).not.toContain('Video download limit')
  })
  it('reads limits in GB', () => {
    expect(gbToMb('2,5')).toBe(2560)
    expect(gbToMb('')).toBeNull()
    expect(gbToMb('lots')).toBeNull()
  })
})

describe('saving download access', () => {
  const start = () => accessSaver({ canDownload: true, quotaMb: 5120 })

  it('never turns downloads back on when the sheet closes after turning them off', () => {
    const saver = start()
    expect(saver.quota('2')).toEqual({ canDownload: true, quotaMb: 2048 })
    expect(saver.toggle()).toEqual({ canDownload: false, quotaMb: 2048 })
    expect(saver.quota('2')).toBeNull()   // the save on close, both requests still in flight
    expect(saver.quota('3')).toEqual({ canDownload: false, quotaMb: 3072 })
  })
  it('forgets a refused request', () => {
    const saver = start()
    saver.failed(saver.toggle())
    expect(saver.toggle()).toEqual({ canDownload: false, quotaMb: 5120 })
  })
  it('keeps a later request when an earlier one is refused', () => {
    const saver = start()
    const first = saver.quota('2')!
    saver.toggle()
    saver.failed(first)
    expect(saver.quota('3')).toEqual({ canDownload: false, quotaMb: 3072 })
  })
})
