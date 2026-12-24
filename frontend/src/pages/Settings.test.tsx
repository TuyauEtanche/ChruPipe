/// <reference types="vite/client" />
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import Settings from './Settings'

let isAdmin = false
vi.mock('../components/auth/AuthGate', () => ({
  useAuth: () => ({ user: { id: 1, username: 'me', isAdmin }, signOut: () => {} }),
}))

const page = (path: string) => renderToStaticMarkup(
  <QueryClientProvider client={new QueryClient()}>
    <MemoryRouter initialEntries={[path]}>
      <Routes><Route path="/settings/*" element={<Settings />} /></Routes>
    </MemoryRouter>
  </QueryClientProvider>,
)

/** The given category pages, one after the other */
const render = (...ids: string[]) => ids.map(id => page(`/settings/${id}`)).join('')

describe('Settings page', () => {
  beforeEach(() => { isAdmin = false })

  it('labels device settings', () => {
    const html = render('appearance', 'content', 'playback', 'sponsorblock', 'privacy')
    for (const label of ['Theme', 'Hide YouTube Shorts', 'Autoplay', 'Preferred quality', 'Enable SponsorBlock', 'Recent searches']) {
      expect(html).toContain(label)
    }
    expect(html).toContain('This device')
  })

  it('labels profile settings and keeps the hidden-channels anchor', () => {
    const html = render('privacy', 'content')
    expect(html).toContain('Your profile')
    expect(html).toContain('Watch history')
    expect(html).toContain('Saved on the server for your profile only. Never shared.')
    expect(html).toContain('id="hidden-channels"')
  })

  it('hides the server settings from non-admins', () => {
    const html = page('/settings') + render('server', 'appearance')
    expect(html).not.toContain('href="/settings/server"')
    expect(html).not.toContain('Trending country')
    expect(html).not.toContain('Everyone')
  })

  it('shows server settings labelled "Everyone" to admins', () => {
    isAdmin = true
    const html = render('server')
    expect(html).toContain('Applies to everyone using this server.')
    expect(html).toContain('Trending country')
    expect(html).toContain('Everyone')
  })
})
