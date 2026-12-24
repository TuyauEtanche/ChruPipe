/// <reference types="vite/client" />
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import ModeSwitch from './ModeSwitch'
import { openingRedirect, useModeStore } from './appMode'
import navbar from '../components/layout/Navbar.tsx?raw'
import sidebar from '../components/layout/Sidebar.tsx?raw'
import profileMenu from '../components/layout/ProfileMenu.tsx?raw'

const auth = vi.hoisted(() => ({ user: { id: 1, username: 'A', isAdmin: false, enabledSides: [] as string[] } }))
vi.mock('../components/auth/AuthGate', () => ({ useAuth: () => ({ user: auth.user, offline: false }) }))

const initial = useModeStore.getState()
beforeEach(() => {
  useModeStore.setState(initial, true)
  auth.user.enabledSides = ['archive']
})

const render = () => renderToStaticMarkup(<MemoryRouter><ModeSwitch /></MemoryRouter>)
const pressed = (html: string) => [...html.matchAll(/aria-pressed="true"[^>]*>.*?<\/svg>([^<]+)</g)].map(m => m[1])

describe('ModeSwitch', () => {
  it('shows two sides while Archive is off', () => {
    auth.user.enabledSides = []
    const html = render()
    expect([...html.matchAll(/<button/g)]).toHaveLength(2)
    expect(html).not.toContain('Archive')
    expect(html).toContain('aria-label="Videos or music"')
  })

  it('shows all three sides, with Videos selected at first', () => {
    const html = render()
    expect(html).toContain('>Archive<')
    expect(html).toContain('aria-label="Videos, music or archive"')
    expect(html).toContain('>Music<')
    expect(pressed(html)).toEqual(['Videos'])
  })
  it('phones: only the active pill shows its label; the others are 40 px icon buttons named by aria-label', () => {
    const html = render()
    const buttons = [...html.matchAll(/<button[^>]*>.*?<\/button>/g)].map(m => m[0])
    expect(buttons).toHaveLength(3)
    for (const b of buttons) {
      expect(b).toMatch(/aria-label="(Videos|Music|Archive)"/)
      expect(b).toContain('min-h-10')
    }
    const [videos, music, archive] = buttons
    expect(videos).toContain('aria-pressed="true"')
    expect(videos).not.toContain('sr-only') // active: plain label
    for (const b of [music, archive]) {
      expect(b).toContain('min-w-10')
      expect(b).toMatch(/<span class="sr-only md:not-sr-only">(Music|Archive)<\/span>/)
    }
    // md and up: padding and height are back to the labelled pill
    expect(music).toContain('md:px-3')
    expect(music).toContain('md:min-h-0')
  })

  it('the pills and the profile circle never shrink, so the circle stays on a 375 px screen', () => {
    expect(render()).toContain('flex shrink-0 items-center rounded-full')
    expect(profileMenu).toMatch(/h-8 w-8 shrink-0/)
    expect(profileMenu).toMatch(/relative ml-1 shrink-0/)
    expect(navbar).toMatch(/h-8 w-8 shrink-0 items-center justify-center rounded-full bg-red-600/)
  })

  it('the profile circle opens the same menu on both sides', () => {
    expect(navbar).toMatch(/<ProfileMenu username=\{user\.username\} phone=\{mode !== 'music'\} \/>/)
    expect(navbar).not.toContain("navigate('/settings#account')")
    expect(profileMenu).toContain('<VersionButton />')
    expect(profileMenu).toContain('to="/settings"')
  })

  it('sits in the top bar, not in the menus', () => {
    expect(navbar).toContain('<ModeSwitch />')
    // Logo, then the switch, then (Music) the arrows: the same spot on both sides
    expect(navbar.indexOf('<ModeSwitch />')).toBeLessThan(navbar.indexOf('<HistoryArrows />'))
    expect(navbar.indexOf('src="/icon.svg"')).toBeLessThan(navbar.indexOf('<ModeSwitch />'))
    expect(sidebar).not.toContain('ModeSwitch')
  })

  it('phones: the logo and name are at the top of the menu, not in the top bar', () => {
    expect(navbar).toMatch(/className="hidden shrink-0 md:block"\s*aria-label="Go home"/)
    expect(sidebar).toContain('src="/icon.svg"')
    expect(sidebar).toMatch(/>StaveCast<\/span>/)
    expect(profileMenu).not.toContain('ModeSwitch')
  })
})

describe('opening the app', () => {
  it('goes to the Music home when Music was the last side', () => {
    expect(openingRedirect('music', '/')).toBe('/music')
  })
  it('stays put otherwise', () => {
    expect(openingRedirect('videos', '/')).toBeNull()
    expect(openingRedirect('music', '/music/liked')).toBeNull()
    expect(openingRedirect('music', '/watch/abc')).toBeNull()
  })
  it('leaves an offline start to "On this device"', () => {
    expect(openingRedirect('music', '/', true)).toBeNull()
  })
})

describe('menus', () => {
  it('the videos side menu no longer has Settings and the version (they are in the profile menu)', () => {
    // Only the phone menu on the Music side keeps them (no profile circle at the right there)
    expect(sidebar.match(/<VersionButton \/>/g)).toHaveLength(1)
    expect(sidebar).toMatch(/mode === 'music' && <div[^>]*>\s*<NavLink\s+to="\/settings"/)
  })
})
