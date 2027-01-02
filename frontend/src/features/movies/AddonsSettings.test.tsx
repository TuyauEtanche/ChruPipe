import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import AddonsSettings, { BUILT_IN_NOTE } from './AddonsSettings'
import type { AddonSummary } from './api'

const auth = vi.hoisted(() => ({ isAdmin: false }))
vi.mock('../../components/auth/AuthGate', () => ({
  useAuth: () => ({ user: { id: 1, username: 'sam', isAdmin: auth.isAdmin, enabledSides: ['movies'] } }),
}))

const addon = (id: number, name: string, more: Partial<AddonSummary> = {}): AddonSummary => ({
  id, name, host: 'example.com', offers: ['stream'], lists: [], enabled: true, freeOnly: true, position: 0, checkedAt: 0, ...more,
})

function page(personalAllowed = true) {
  const client = new QueryClient()
  client.setQueryData(['movies', 'addons'], {
    personalAllowed, personalFreeOnly: true, server: [{ name: 'Shared one', offers: ['stream'] }], own: [addon(2, 'Mine')],
  })
  client.setQueryData(['movies-admin', 'addons'], [addon(1, 'Built in', { builtIn: true })])
  client.setQueryData(['movies-admin', 'settings'], { personalAllowed, personalFreeOnly: true })
  return renderToStaticMarkup(
    <QueryClientProvider client={client}><AddonsSettings showToast={() => {}} /></QueryClientProvider>,
  )
}

describe('the add-on page', () => {
  it('shows a profile its own, and the names of the ones for everyone', () => {
    auth.isAdmin = false
    const html = page()
    for (const text of ['Mine', 'Only you can see these', 'free titles only', 'Shared one', 'Add add-on', 'Use Mine']) {
      expect(html).toContain(text)
    }
    expect(html).not.toContain('People may add their own')
    expect(html).not.toContain(BUILT_IN_NOTE)
  })

  it("gives the admin the switches and says what comes with StaveCast", () => {
    auth.isAdmin = true
    const html = page()
    for (const text of ['People may add their own', 'Comes with StaveCast', BUILT_IN_NOTE]) expect(html).toContain(text)
  })

  it('leaves only Remove for own add-ons once they are switched off', () => {
    auth.isAdmin = false
    const html = page(false)
    expect(html).toContain('turned off your own add-ons')
    expect(html).toContain('Remove Mine')
    expect(html).not.toContain('Use Mine')
    expect(html).not.toContain('Add add-on')
  })
})
