// @vitest-environment jsdom
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import AuthGate from './AuthGate'
import { AccountSection } from '../settings/AccountSettings'
import { ManageProfile, RemoveConfirm } from '../../pages/admin/ProfileSheets'
import { AutoProfiles } from '../../pages/admin/TailscaleAdmin'
import type { AuthStatus, TailscaleSettings, UserModel } from '../../types'

const api = vi.hoisted(() => ({
  status: vi.fn(), tailscaleSignIn: vi.fn(), login: vi.fn(), logout: vi.fn(), setup: vi.fn(),
  changePassword: vi.fn(), linkTailscale: vi.fn(), unlinkTailscale: vi.fn(),
  tailscaleSettings: vi.fn(), setTailscaleLogins: vi.fn(), setTailscaleAutoCreate: vi.fn(),
}))
const bound = vi.hoisted(() => ({ offline: [] as (number | null)[], episodes: [] as (number | null)[], synced: [] as (number | null)[] }))

vi.mock('../../api/client', () => ({
  authApi: api,
  usersApi: api,
  apiErrorMessage: (error: unknown, fallback: string) => (error as Error)?.message || fallback,
  SIGNED_OUT_EVENT: 'chrupipe:signed-out',
}))
vi.mock('../../features/podcast/episodeProgressSync', () => ({
  bindEpisodeProgress: (id: number | null) => bound.episodes.push(id), startEpisodeProgressSync: () => () => {},
}))
vi.mock('../../connect/syncedValues', () => ({
  syncedValues: { bind: (id: number | null) => bound.synced.push(id), start: () => () => {} },
}))
vi.mock('../../offline/downloader', () => ({
  setOfflineProfile: (profile: { id: number } | null) => bound.offline.push(profile?.id ?? null),
}))

const person = (id: number, username: string, patch: Partial<UserModel> = {}): UserModel => ({
  id, username, isAdmin: false, createdAt: '', canDownload: false, downloadQuotaMb: null,
  passwordChangeRequired: false, hasPassword: true, ...patch,
})
const SAM = person(2, 'Sam')
const signedOut = (patch: Partial<NonNullable<AuthStatus['tailscale']>> = {}): AuthStatus =>
  ({ needsSetup: false, user: null, tailscale: { name: 'Sam', linked: true, canCreate: false, ...patch } })
const signedIn = (user: UserModel, linkedHere = true): AuthStatus =>
  ({ needsSetup: false, user, tailscale: { name: user.username, linked: true, canCreate: false, login: 'someone@example.com', linkedHere } })

/** What the server says now */
let server: AuthStatus
let box: HTMLDivElement
let root: Root
let client: QueryClient

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.resetAllMocks()
  localStorage.clear()
  bound.offline.length = bound.episodes.length = bound.synced.length = 0
  server = signedOut()
  api.status.mockImplementation(async () => server)
  api.tailscaleSignIn.mockImplementation(async () => { server = signedIn(SAM); return SAM })
  api.logout.mockImplementation(async () => { server = signedOut() })
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  box = document.body.appendChild(document.createElement('div'))
  root = createRoot(box)
})
afterEach(async () => {
  await act(async () => root.unmount())
  box.remove()
  vi.unstubAllGlobals()
})

// One act per turn: effects only run when an act ends, and each step here waits for the one before
const settle = async () => { for (let i = 0; i < 12; i++) await act(() => new Promise<void>(r => setTimeout(r, 1))) }
const show = async (element: ReactNode) => {
  await act(async () => root.render(<QueryClientProvider client={client}>{element}</QueryClientProvider>))
  await settle()
}
const app = () => show(<AuthGate><AccountSection /></AuthGate>)
const button = (text: string) => [...box.querySelectorAll('button')].find(b => b.textContent?.trim() === text || b.getAttribute('aria-label') === text)
const click = async (text: string) => {
  const target = button(text)
  expect(target, `button "${text}" in ${box.textContent}`).toBeTruthy()
  await act(async () => target!.click())
  await settle()
}
const type = async (label: string, value: string) => {
  const field = box.querySelector<HTMLInputElement>(`input[aria-label="${label}"], input[placeholder="${label}"]`)!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value)
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
const submit = async () => {
  await act(async () => { box.querySelector('form')!.requestSubmit() })
  await settle()
}

describe('signing in by Tailscale', () => {
  it('signs a first visit in without a form', async () => {
    await app()
    expect(api.tailscaleSignIn).toHaveBeenCalledTimes(1)
    expect(box.textContent).toContain('Use another profile')
  })

  it('tries once, then shows the form with the reason', async () => {
    api.tailscaleSignIn.mockRejectedValue(new Error('This server is busy'))
    await app()
    await act(async () => { await client.invalidateQueries() })
    await settle()
    expect(api.tailscaleSignIn).toHaveBeenCalledTimes(1)
    expect(box.querySelector('[role="alert"]')?.textContent).toBe('This server is busy')
    expect(button('Sign in')).toBeTruthy()
  })

  it('does not loop when signing in leaves the device signed out', async () => {
    api.tailscaleSignIn.mockResolvedValue(SAM)
    await app()
    expect(api.tailscaleSignIn).toHaveBeenCalledTimes(1)
    expect(button('Sign in')).toBeTruthy()
  })

  it('stays signed out after signing out, until Continue as', async () => {
    await app()
    await click('Use another profile')
    expect(api.tailscaleSignIn).toHaveBeenCalledTimes(1)
    await click('Continue as Sam')
    expect(api.tailscaleSignIn).toHaveBeenCalledTimes(2)
    expect(localStorage.getItem('chrupipe:tailscale-signed-out')).toBeNull()
    expect(box.textContent).toContain('Use another profile')
  })

  it('signs back in after a session ends by itself, as whoever Tailscale says now', async () => {
    await app()
    const alex = person(3, 'Alex')
    server = signedOut({ name: 'Alex' })
    api.tailscaleSignIn.mockImplementation(async () => { server = signedIn(alex); return alex })
    await act(async () => { window.dispatchEvent(new Event('chrupipe:signed-out')) })
    await settle()
    expect(box.textContent).toContain('Alex')
    expect(api.tailscaleSignIn).toHaveBeenCalledTimes(2)
    // Everything kept on the device now belongs to the new person
    expect(bound.offline.slice(-1)[0]).toBe(3)
    expect(bound.episodes.slice(-1)[0]).toBe(3)
    expect(bound.synced.slice(-1)[0]).toBe(3)
    expect(JSON.parse(localStorage.getItem('chrupipe:last-user')!).id).toBe(3)
  })

  it('tells someone without a link what to do', async () => {
    server = signedOut({ linked: false })
    await app()
    expect(api.tailscaleSignIn).not.toHaveBeenCalled()
    expect(box.textContent).toContain('Ask whoever runs this StaveCast server to link your Tailscale account.')
  })

  it('leaves the form as it was without Tailscale', async () => {
    server = { needsSetup: false, user: null, tailscale: null }
    await app()
    expect(api.tailscaleSignIn).not.toHaveBeenCalled()
    expect(box.textContent).not.toContain('Tailscale')
  })

  it('still opens offline after a Tailscale sign-in', async () => {
    await app()
    await act(async () => root.unmount())
    client.clear()
    api.status.mockRejectedValue(new Error('offline'))
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    root = createRoot(box)
    await app()
    expect(box.textContent).toContain('Sam')
    expect(api.tailscaleSignIn).toHaveBeenCalledTimes(1)
    vi.restoreAllMocks()
  })
})

describe('Settings > Account', () => {
  it('sets a first password without asking for a current one', async () => {
    server = signedIn(person(2, 'Sam', { hasPassword: false }))
    await app()
    expect(button('Unlink Tailscale')).toBeUndefined()
    await click('Set a password')
    expect(box.querySelector('[placeholder="Current password"]')).toBeNull()
    await type('New password', 'Green-Valley-63x')
    await submit()
    expect(api.changePassword).toHaveBeenCalledWith('', 'Green-Valley-63x')
  })

  it('links with the current password', async () => {
    server = signedIn(SAM, false)
    api.linkTailscale.mockImplementation(async () => { server = signedIn(SAM) })
    await app()
    await click('Link my Tailscale account')
    await type('Current password', 'secret')
    await submit()
    expect(api.linkTailscale).toHaveBeenCalledWith('secret')
    expect(button('Unlink Tailscale')).toBeTruthy()
  })

  it('unlinking does not sign straight back in', async () => {
    server = signedIn(SAM)
    api.unlinkTailscale.mockImplementation(async () => { server = signedOut({ linked: false, canCreate: true }) })
    await app()
    await click('Unlink Tailscale')
    expect(api.tailscaleSignIn).not.toHaveBeenCalled()
    expect(button('Sign in')).toBeTruthy()
  })
})

describe('admin', () => {
  const admin = person(1, 'Owner', { isAdmin: true })
  const settings = (patch: Partial<TailscaleSettings> = {}) =>
    api.tailscaleSettings.mockResolvedValue({ serverEnabled: true, autoCreate: true, ...patch })
  /** AuthGate supplies useAuth, signed in as the admin */
  const asAdmin = async (element: ReactNode) => {
    server = { needsSetup: false, user: admin, tailscale: null }
    await show(<AuthGate>{element}</AuthGate>)
  }

  it('shows nothing about Tailscale when the server has it off', async () => {
    settings({ serverEnabled: false })
    await asAdmin(<><AutoProfiles /><ManageProfile user={SAM} onChanged={() => {}} onRemoved={() => {}} /></>)
    expect(box.textContent).not.toContain('Tailscale')
  })

  it('warns before removing the only way into a profile', async () => {
    settings()
    api.setTailscaleLogins.mockResolvedValue(person(2, 'Sam'))
    const user = person(2, 'Sam', { hasPassword: false, tailscaleLogins: ['someone@example.com'] })
    await asAdmin(<ManageProfile user={user} onChanged={() => {}} onRemoved={() => {}} />)
    await click('Remove someone@example.com')
    expect(api.setTailscaleLogins).not.toHaveBeenCalled()
    expect(box.textContent).toContain('locks them out')
    await click('Remove anyway')
    expect(api.setTailscaleLogins).toHaveBeenCalledWith(2, [])
  })

  it('switches automatic profiles', async () => {
    settings({ autoCreate: false })
    api.setTailscaleAutoCreate.mockResolvedValue({ serverEnabled: true, autoCreate: true })
    await asAdmin(<AutoProfiles />)
    await click('Create profiles automatically for new Tailscale users')
    expect(api.setTailscaleAutoCreate).toHaveBeenCalledWith(true)
  })

  it('says a removed person can come back while automatic profiles are on', async () => {
    settings()
    await asAdmin(<RemoveConfirm user={SAM} onRemoved={() => {}} onCancel={() => {}} />)
    expect(box.textContent).toContain('new, empty profile')
  })
})
