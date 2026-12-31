import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import VideoPanel from '../../features/video/library/VideoPanel'
import ArchivePanel from '../../features/archive/ArchivePanel'
import { SideSearchBox } from '../layout/TopBarParts'
import HomeChips from '../../features/video/home/HomeChips'

const data = vi.hoisted(() => ({ history: [] as unknown[] }))
vi.mock('../../hooks', () => {
  const query = (value: unknown) => ({ data: value, isLoading: false, isError: false, refetch: () => {} })
  return {
    usePlaylists: () => query([{ id: 4, name: 'Mine', description: '', createdAt: '2026-01-01T00:00:00Z', videoCount: 2 }]),
    useSubscriptions: () => query([]), useWatchlist: () => query([]), useHistory: () => query(data.history),
    useCreatePlaylist: () => ({}),
  }
})
vi.mock('../../store/useAppStore', () => ({
  useAppStore: (select: (s: unknown) => unknown) =>
    select({ videoLibraryFilter: 'all', videoLibrarySort: 'recents', videoLibraryView: 'list' }),
}))

const render = (node: JSX.Element, path = '/') =>
  renderToStaticMarkup(<MemoryRouter initialEntries={[path]}>{node}</MemoryRouter>)

describe('the computer panels', () => {
  it('Videos: the library rows, a link to Subscriptions and a new playlist', () => {
    const html = render(<VideoPanel />, '/feed')
    for (const to of ['/library', '/watchlist', '/history', '/offline', '/playlist/4']) expect(html).toContain(`href="${to}"`)
    expect(html).toMatch(/aria-current="page"[^>]*href="\/feed"/)
    expect(html).toContain('aria-label="New playlist"')
  })

  it('Archive: unfinished VODs with their progress, and Streamers', () => {
    expect(render(<ArchivePanel />, '/archive')).toContain('VODs you start will appear here.')
    data.history = [{ videoId: 's:a', service: 'archive', title: 'Half', duration: 100, watchedSeconds: 40, thumbnailUrl: '', watchedAt: '1' }]
    const html = render(<ArchivePanel />, '/archive/wubby')
    expect(html).toContain('Half')
    expect(html).toContain('width:40%')
    expect(html).toContain('href="/archive/streamers"')
    expect(html).toContain('href="/archive/library"')
  })
})

describe('the top bar', () => {
  it('has a Home button and shows what the search page is showing', () => {
    const html = render(<SideSearchBox home="/archive" homeLabel="Archive home" label="Search VODs"
      placeholder="Search VODs" current="bath" search={q => q} />)
    expect(html).toContain('href="/archive"')
    expect(html).toContain('value="bath"')
  })

  it('the only chips are All and Popular', () => {
    const chips = render(<HomeChips selected="all" />)
    expect([...chips.matchAll(/href="([^"]*)"/g)].map(m => m[1])).toEqual(['/', '/popular'])
    expect(chips).not.toContain('<button')
  })

  it('Popular is a chip on computers too', () => {
    expect(render(<HomeChips selected="all" />)).not.toContain('md:hidden')
  })
})
