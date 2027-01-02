import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import Settings from '../Settings'
import { modeForPath } from '../../mode/appMode'
import { useAppStore } from '../../store/useAppStore'
import { summarize } from './summaries'
import { CATEGORIES, settingsRedirect } from './categories'

const auth = vi.hoisted(() => ({ isAdmin: false }))
vi.mock('../../components/auth/AuthGate', () => ({
  useAuth: () => ({ user: { id: 1, username: 'sam', isAdmin: auth.isAdmin }, signOut: () => {} }),
}))

const initial = useAppStore.getState()
beforeEach(() => { auth.isAdmin = false })
afterEach(() => vi.unstubAllGlobals())

const desktop = () => vi.stubGlobal('matchMedia', () => ({ matches: true }))
const render = (path: string) => renderToStaticMarkup(
  <QueryClientProvider client={new QueryClient()}>
    <MemoryRouter initialEntries={[path]}>
      <Routes><Route path="/settings/*" element={<Settings />} /></Routes>
    </MemoryRouter>
  </QueryClientProvider>,
)

const NAMES = ['Account', 'Appearance', 'Video playback', 'Music &amp; podcasts', 'Content', 'SponsorBlock',
  'Remote playback', 'Privacy &amp; data', 'About']

describe('category list', () => {
  it.each([false, true])('lists every category and no Server (admin: %s)', isAdmin => {
    auth.isAdmin = isAdmin
    const html = render('/settings')
    for (const name of NAMES) expect(html).toContain(`>${name}<`)
    expect(html).not.toContain('href="/settings/server"')
  })

  it('has Movies & TV only for the admin while the side is off', () => {
    expect(render('/settings')).not.toContain('href="/settings/movies"')
    auth.isAdmin = true
    expect(render('/settings')).toContain('href="/settings/movies"')
  })
})

describe('each category page', () => {
  const rows: Record<string, string[]> = {
    account: ['sam', 'Sign out', 'Change password'],
    appearance: ['>Theme'],
    playback: ['Autoplay', 'Background audio', 'Preferred quality', 'Default playback speed', 'Show subtitles by default', 'Subtitle languages', 'Audio languages'],
    music: ['Music: skip talking parts', 'Song download quality'],
    movies: ['For everyone', 'Add add-on'],
    content: ['Hide YouTube Shorts', 'Hide members-only videos', 'Hidden from Popular'],
    sponsorblock: ['Enable SponsorBlock'],
    remote: ['Use remote playback on this device'],
    privacy: ['Watch history', 'Recent searches', 'Export your data', 'Import your data'],
    about: ['NewPipeExtractor', 'Music diagnostics'],
  }
  it.each(CATEGORIES.map(c => c.id))('%s shows its rows', id => {
    auth.isAdmin = true
    const html = render(`/settings/${id}`)
    for (const row of rows[id]) expect(html).toContain(row)
  })
})

describe('layout', () => {
  it('phones show one thing at a time: the list, or a page with a way back', () => {
    expect(render('/settings')).not.toContain('Sign out')
    const page = render('/settings/appearance')
    expect(page).not.toContain('aria-label="Settings categories"')
    expect(page).toMatch(/href="\/settings"[^>]*>.*?Settings<\/a>/)
  })
  it('computers show the list beside the page, with the page marked', () => {
    desktop()
    const html = render('/settings/appearance')
    expect(html).toContain('aria-label="Settings categories"')
    expect(html).toContain('>Theme')
    expect(html).toMatch(/aria-current="page"[^>]*href="\/settings\/appearance"/)
  })
})

describe('addresses', () => {
  it('phones stay on the list; computers open Account', () => {
    expect(settingsRedirect('', '', false, false)).toBeNull()
    expect(settingsRedirect('', '', true, false)).toBe('/settings/account')
  })
  it('keeps old anchor links working', () => {
    for (const wide of [false, true]) {
      expect(settingsRedirect('', '#hidden-channels', wide, false)).toBe('/settings/content#hidden-channels')
    }
  })
  it('sends unknown pages back to the list', () => {
    expect(settingsRedirect('nope', '', false, true)).toBe('/settings')
    expect(settingsRedirect('playback/more', '', false, true)).toBe('/settings')
  })
  it('sends the old Server address to the admin area, or to Settings for non-admins', () => {
    for (const wide of [false, true]) {
      expect(settingsRedirect('server', '', wide, true)).toBe('/admin/server')
      expect(settingsRedirect('server', '', wide, false)).toBe('/settings')
    }
  })
  it('keeps whichever mode you were in', () => {
    expect(modeForPath('/settings/playback')).toBeNull()
  })
})

describe('summaries', () => {
  const other = { username: 'sam', isAdmin: false, songQuality: 'saver' as const, remoteOn: false, deviceName: 'Phone', hiddenChannels: 2 }
  const summary = (patch: Partial<typeof initial> = {}) => summarize({ ...initial, ...patch }, other)

  it('show what video playback is set to', () => {
    expect(summary({ preferredQuality: '720p', playbackRate: 1.5, subtitlesEnabled: true }).playback).toBe('720p · 1.5x · Subtitles on')
  })
  it('show SponsorBlock off, or how many categories', () => {
    expect(summary({ sponsorBlockEnabled: false }).sponsorblock).toBe('Off')
    expect(summary({ sponsorBlockEnabled: true, sponsorBlockCategories: ['sponsor', 'intro'] }).sponsorblock).toBe('2 categories')
  })
  it('count hidden channels and name the song quality', () => {
    expect(summary({ hideShorts: true, hideMembersOnly: false }).content).toBe('Shorts hidden · 2 hidden channels')
    expect(summary({ hideShorts: false, hideMembersOnly: true }).content).toBe('Shorts shown · Members-only hidden · 2 hidden channels')
    expect(summary().music).toContain('Low song downloads')
  })
  it('appear under each category in the list', () => {
    expect(render('/settings')).toContain('720p · 1x · Subtitles off')
  })
})
