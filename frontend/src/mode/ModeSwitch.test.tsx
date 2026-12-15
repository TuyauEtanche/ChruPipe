/// <reference types="vite/client" />
import { beforeEach, describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import ModeSwitch from './ModeSwitch'
import { openingRedirect, useModeStore } from './appMode'
import navbar from '../components/layout/Navbar.tsx?raw'
import sidebar from '../components/layout/Sidebar.tsx?raw'
import profileMenu from '../components/layout/ProfileMenu.tsx?raw'

const initial = useModeStore.getState()
beforeEach(() => useModeStore.setState(initial, true))

const render = () => renderToStaticMarkup(<MemoryRouter><ModeSwitch /></MemoryRouter>)
const pressed = (html: string) => [...html.matchAll(/aria-pressed="true"[^>]*>.*?<\/svg>([^<]+)</g)].map(m => m[1])

describe('ModeSwitch', () => {
  it('shows all three sides, with Videos selected at first', () => {
    const html = render()
    expect(html).toContain('>Archive<')
    expect(html).toContain('aria-label="Videos, music or archive"')
    expect(html).toContain('>Music<')
    expect(pressed(html)).toEqual(['Videos'])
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
    expect(sidebar).toMatch(/>ChruPipe<\/span>/)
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
