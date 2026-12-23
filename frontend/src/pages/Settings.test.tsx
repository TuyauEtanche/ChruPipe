/// <reference types="vite/client" />
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import Settings from './Settings'

let isAdmin = false
vi.mock('../components/auth/AuthGate', () => ({
  useAuth: () => ({ user: { id: 1, username: 'me', isAdmin }, signOut: () => {} }),
}))

const render = () => renderToStaticMarkup(
  <QueryClientProvider client={new QueryClient()}>
    <MemoryRouter><Settings /></MemoryRouter>
  </QueryClientProvider>,
)

describe('Settings page', () => {
  beforeEach(() => { isAdmin = false })

  it('labels device settings', () => {
    const html = render()
    for (const label of ['Theme', 'Hide YouTube Shorts', 'Autoplay', 'Preferred quality', 'Enable SponsorBlock', 'Recent searches']) {
      expect(html).toContain(label)
    }
    expect(html).toContain('This device')
  })

  it('labels profile settings and keeps the hidden-channels anchor', () => {
    const html = render()
    expect(html).toContain('Your profile')
    expect(html).toContain('Watch history')
    expect(html).toContain('Saved on the server for your profile only. Never shared.')
    expect(html).toContain('id="hidden-channels"')
  })

  it('hides the server group from non-admins', () => {
    const html = render()
    expect(html).not.toContain('Server settings')
    expect(html).not.toContain('Trending country')
    expect(html).not.toContain('Everyone')
  })

  it('shows server settings labelled "Everyone" to admins', () => {
    isAdmin = true
    const html = render()
    expect(html).toContain('Server settings')
    expect(html).toContain('Trending country')
    expect(html).toContain('Everyone')
  })
})
