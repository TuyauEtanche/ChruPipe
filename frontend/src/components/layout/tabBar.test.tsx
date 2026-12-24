import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { TabBarView } from './TabBar'
import OtherSideSearch from './OtherSideSearch'
import { SIDES } from '../../mode/sides'

const auth = vi.hoisted(() => ({ enabledSides: [] as string[] }))
vi.mock('../auth/AuthGate', () => ({ useAuth: () => ({ user: { id: 1, enabledSides: auth.enabledSides } }) }))

const videos = SIDES.find(side => side.id === 'videos')!
const lit = (pathname: string) => videos.tabs.filter(tab => tab.lit?.(pathname)).map(tab => tab.label)

describe('the Videos tab bar', () => {
  it('has Home, Search, Library and Subscriptions', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter><TabBarView label="Videos" tabs={videos.tabs} pathname="/" onCreate={() => {}} /></MemoryRouter>)
    expect([...html.matchAll(/<span>([^<]+)<\/span>/g)].map(m => m[1])).toEqual(['Home', 'Search', 'Library', 'Subscriptions'])
    expect(html).toContain('min-h-11')
    expect(html.match(/aria-current="page"/g)).toHaveLength(1)
  })

  it.each([
    ['/', 'Home'], ['/popular', 'Home'], ['/search', 'Search'], ['/feed', 'Subscriptions'],
    ['/library', 'Library'], ['/watchlist', 'Library'], ['/history', 'Library'], ['/subscriptions', 'Library'],
    ['/playlist/3', 'Library'], ['/youtube-playlist/x', 'Library'], ['/offline/list', 'Library'], ['/downloads/1/play', 'Library'],
  ])('%s lights %s', (path, label) => expect(lit(path)).toEqual([label]))

  it.each(['/watch/abc', '/channel/x', '/settings', '/admin'])('%s lights nothing', path => expect(lit(path)).toEqual([]))

  it('every side has tabs', () => {
    for (const side of SIDES) expect(side.tabs.length).toBeGreaterThan(0)
  })
})

describe('the same search on another side', () => {
  const link = (current: 'videos' | 'music', query: string) =>
    renderToStaticMarkup(<MemoryRouter><OtherSideSearch current={current} query={query} /></MemoryRouter>)

  it('offers the other side, with the same words', () => {
    expect(link('videos', 'a b')).toContain('href="/music/search?q=a%20b"')
    expect(link('videos', 'a b')).toContain('Same search in Music')
    expect(link('music', 'a b')).toContain('href="/search?q=a%20b&amp;service=youtube"')
  })

  it('offers nothing without words, or a side that is off or has no search', () => {
    expect(link('videos', '')).toBe('')
    auth.enabledSides = ['archive']
    expect(link('music', 'x')).toContain('href="/archive/search?q=x"')
    auth.enabledSides = []
    expect(link('music', 'x')).not.toContain('Archive')
  })
})
