/// <reference types="vite/client" />
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import ModeSwitch from './ModeSwitch'
import { FlaskConical } from 'lucide-react'
import { SIDES, type Side } from './sides'
import { openingRedirect, useModeStore, type AppMode } from './appMode'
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
  it('up to three sides: every name shows, at equal widths, 44 px tall on phones', () => {
    for (const sides of [[], ['archive']]) {
      auth.user.enabledSides = sides
      const html = render()
      expect(html).toContain('auto-cols-fr')
      const buttons = [...html.matchAll(/<button[^>]*>.*?<\/button>/g)].map(m => m[0])
      expect(buttons).toHaveLength(2 + sides.length)
      for (const b of buttons) {
        const label = b.match(/aria-label="(\w+)"/)![1]
        expect(b).toContain(`</svg>${label}</button>`)
        expect(b).toContain('min-h-11')
        // Narrow phones drop the icon, never the name
        expect(b).toContain('hidden min-[360px]:block')
      }
    }
  })

  it('four or five sides: only the side you are on keeps its name, the others are named icons', () => {
    const extra = (n: number): Side => ({ id: `x${n}` as AppMode, label: `Extra${n}`, name: '', icon: FlaskConical, home: `/x${n}`, basePath: `/x${n}`, optional: false, tabs: [] })
    for (const count of [1, 2]) {
      const added = Array.from({ length: count }, (_, i) => extra(i))
      SIDES.push(...added)
      try {
        const buttons = [...render().matchAll(/<button[^>]*>.*?<\/button>/g)].map(m => m[0])
        expect(buttons).toHaveLength(3 + count)
        expect(buttons[0]).toContain('</svg>Videos</button>')
        for (const b of buttons.slice(1)) {
          expect(b).toContain('</svg></button>')
          expect(b).toMatch(/aria-label="\w+"/)
          expect(b).toContain('min-w-11')
        }
      } finally {
        SIDES.splice(-count)
      }
    }
  })

  it('the switch and the profile circle never shrink, so the row holds on a 375 px screen', () => {
    expect(render()).toContain('shrink-0 items-center rounded-full')
    expect(profileMenu).toMatch(/h-11 w-11 shrink-0/)
    expect(profileMenu).toMatch(/relative ml-1 hidden shrink-0 md:block/)
    expect(navbar).toMatch(/md:hidden flex h-11 w-11 shrink-0/)
  })

  it('every side has the same circle: it opens the sliding menu on phones, the dropdown on computers', () => {
    expect(navbar).toContain('<ProfileMenu username={user.username} />')
    expect(navbar).toContain('aria-label="Account and menu"')
    expect(navbar).toContain('aria-expanded={menuOpen}')
    expect(navbar).not.toContain('toggleTheme')
    expect(profileMenu).toContain('<AccountMenuItems')
    expect(sidebar).toContain('<AccountMenuItems')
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

