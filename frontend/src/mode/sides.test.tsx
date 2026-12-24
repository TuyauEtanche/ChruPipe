import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { FlaskConical } from 'lucide-react'
import ModeSwitch from './ModeSwitch'
import SideRoute from './SideRoute'
import { enabledSides, SIDES, type Side } from './sides'
import { modeForPath, useModeStore, type AppMode } from './appMode'
import ShownSides from '../pages/settings/ShownSides'
import History, { confirmClear } from '../pages/History'

const auth = vi.hoisted(() => ({
  offline: false,
  user: { id: 1, username: 'A', isAdmin: false } as { id: number; username: string; isAdmin: boolean; enabledSides?: string[] },
}))
vi.mock('../components/auth/AuthGate', () => ({ useAuth: () => auth }))

const initial = useModeStore.getState()
beforeEach(() => {
  useModeStore.setState(initial, true)
  auth.offline = false
  auth.user.enabledSides = undefined
})

const render = (node: JSX.Element, client = new QueryClient(), at = '/') => renderToStaticMarkup(
  <QueryClientProvider client={client}><MemoryRouter initialEntries={[at]}>{node}</MemoryRouter></QueryClientProvider>,
)
const ids = (user: { enabledSides?: string[] }) => enabledSides(user).map(side => side.id)

describe('which sides a profile sees', () => {
  it('a profile with no field (remembered for offline mode) has Archive off', () => {
    expect(ids({})).toEqual(['videos', 'music'])
    expect(ids({ enabledSides: ['gone'] })).toEqual(['videos', 'music'])
    expect(ids({ enabledSides: ['archive'] })).toEqual(['videos', 'music', 'archive'])
  })

  it('a new side in the list shows in the switch and in Settings with no other change', () => {
    const fake: Side = {
      id: 'lab' as AppMode, label: 'Lab', name: 'StaveCast Lab', icon: FlaskConical, home: '/lab', basePath: '/lab',
      optional: true, description: 'Experiments',
    }
    SIDES.push(fake)
    try {
      expect(render(<ShownSides />)).toContain('Experiments')
      expect(render(<ModeSwitch />)).not.toContain('Lab')
      auth.user.enabledSides = ['lab']
      expect(render(<ModeSwitch />)).toContain('aria-label="Videos, music or lab"')
      expect(modeForPath('/lab/x')).toBe('lab')
    } finally {
      SIDES.pop()
    }
  })

  it('leaving a side that was switched off goes back to Videos and forgets its last page', () => {
    useModeStore.getState().visit('/archive/wubby')
    expect(useModeStore.getState().mode).toBe('archive')
    useModeStore.getState().leave('archive')
    expect(useModeStore.getState().mode).toBe('videos')
    expect(useModeStore.getState().lastPath.archive).toBe('/archive')
  })
})

describe('Archive pages', () => {
  const routes = (
    <Routes>
      <Route element={<SideRoute side="archive" />}>
        <Route path="/archive" element={<p>streamers</p>} />
      </Route>
    </Routes>
  )
  it('are only mounted while the side is on', () => {
    expect(render(routes, new QueryClient(), '/archive')).not.toContain('streamers')
    auth.user.enabledSides = ['archive']
    expect(render(routes, new QueryClient(), '/archive')).toContain('streamers')
  })
})

describe('Settings > Content, shown at the top', () => {
  it('Videos and Music are always on; Archive has a switch that follows the profile', () => {
    const off = render(<ShownSides />)
    expect(off).toContain('Shown at the top of the app')
    expect(off.match(/Always on/g)).toHaveLength(2)
    expect(off.match(/role="switch"/g)).toHaveLength(1)
    expect(off).toContain('aria-checked="false"')
    expect(off).toContain('Your profile')
    auth.user.enabledSides = ['archive']
    expect(render(<ShownSides />)).toContain('aria-checked="true"')
  })

  it('cannot be switched with no connection', () => {
    auth.offline = true
    expect(render(<ShownSides />)).toContain('disabled=""')
  })
})

describe('History', () => {
  const entry = (id: number, title: string, service: string) =>
    ({ id, videoId: `v${id}`, url: '', title, uploader: 'U', thumbnailUrl: '', duration: 10, watchedSeconds: 1, watchedAt: '2026-12-01T00:00:00', service })
  const withHistory = (...items: ReturnType<typeof entry>[]) => {
    const client = new QueryClient()
    client.setQueryData(['history'], items)
    return render(<History />, client)
  }

  it('hides Archive entries while the side is off', () => {
    const items = [entry(1, 'A video', 'youtube'), entry(2, 'A stream', 'archive')]
    expect(withHistory(...items)).not.toContain('A stream')
    expect(withHistory(...items)).toContain('A video')
    auth.user.enabledSides = ['archive']
    expect(withHistory(...items)).toContain('A stream')
  })

  it('shows the normal empty message when only hidden entries are left', () => {
    expect(withHistory(entry(2, 'A stream', 'archive'))).toContain('No watch history')
  })

  it('Clear All asks first only when it would clear hidden entries', () => {
    const asked: string[] = []
    const ask = (answer: boolean) => (message: string) => { asked.push(message); return answer }
    expect(confirmClear(0, ask(false))).toBe(true)
    expect(asked).toEqual([])
    expect(confirmClear(1, ask(false))).toBe(false)
    expect(asked).toEqual(['This also clears your Archive history, which is hidden while Archive is off.'])
  })
})
