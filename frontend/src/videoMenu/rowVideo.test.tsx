import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { rowVideo } from './rowVideo'
import { menuEntries } from './menuEntries'
import { rowToFocus } from './useRowFocus'
import Watchlist from '../features/video/library/Watchlist'
import History from '../features/video/library/History'
import PlaylistView from '../features/video/library/PlaylistView'

// History asks which sides the profile has
vi.mock('../components/auth/AuthGate', () => ({ useAuth: () => ({ user: { id: 1 }, offline: false }) }))

const row = (videoId: string, url = '') => ({ id: 1, videoId, url, title: 'A title', uploader: 'U', thumbnailUrl: '', duration: 60, service: 'youtube', watchedAt: '2026-01-01T00:00:00', watchedSeconds: 1, addedAt: '' })

describe('a row as a video', () => {
  it('reads the service from the id, not from what the server says', () => {
    expect(rowVideo(row('dQw4w9WgXcQ'))).toMatchObject({ service: 'youtube', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' })
    expect(rowVideo(row('https://soundcloud.com/a/b'))).toMatchObject({ service: 'other', url: 'https://soundcloud.com/a/b' })
    expect(rowVideo(row('wubby:dec_2026/14.mp4'))).toMatchObject({ service: 'archive' })
  })

  it('so the menu offers what fits, and never Hide', () => {
    const state = { canDownload: true, queued: false, inWatchLater: true, watched: false, canHideChannel: false, noHide: true }
    const ids = (id: string) => menuEntries(rowVideo(row(id)), state).map(e => e.id)
    expect(ids('dQw4w9WgXcQ')).toContain('download')
    expect(ids('dQw4w9WgXcQ')).not.toContain('hide')
    expect(ids('https://soundcloud.com/a/b')).not.toContain('download')
    expect(ids('wubby:x.mp4')).toEqual(['watched'])
  })
})

describe('list pages', () => {
  const page = (path: string, route: string, element: JSX.Element) => {
    const client = new QueryClient()
    client.setQueryData(['watchlist'], [row('abc')])
    client.setQueryData(['history'], [row('abc')])
    client.setQueryData(['playlist', 5], { id: 5, name: 'P', description: '', createdAt: '', videos: [{ ...row('abc'), position: 0 }] })
    return renderToStaticMarkup(
      <QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}><Routes><Route path={route} element={element} /></Routes></MemoryRouter></QueryClientProvider>,
    )
  }

  it.each([
    ['Watch later', page('/w', '/w', <Watchlist />), 'from Watch later'],
    ['History', page('/h', '/h', <History />), 'from history'],
    ['a playlist', page('/p/5', '/p/:id', <PlaylistView />), 'from playlist'],
  ])('%s has the ⋮ and the bin, and no eye', (_, html, bin) => {
    expect(html).toContain('aria-label="More for A title"')
    expect(html).toContain(`aria-label="Remove A title ${bin}"`)
    expect(html).not.toContain('Mark as watched')
  })
})

describe('Play all on a playlist page', () => {
  const html = (videos: ReturnType<typeof row>[]) => {
    const client = new QueryClient()
    client.setQueryData(['playlist', 5], { id: 5, name: 'P', description: '', createdAt: '', videos })
    return renderToStaticMarkup(
      <QueryClientProvider client={client}><MemoryRouter initialEntries={['/p/5']}><Routes><Route path="/p/:id" element={<PlaylistView />} /></Routes></MemoryRouter></QueryClientProvider>,
    )
  }

  it('is offered with Shuffle when something can be played in a row', () => {
    expect(html([row('dQw4w9WgXcQ')])).toContain('Play all')
    expect(html([row('dQw4w9WgXcQ')])).toContain('Shuffle')
    expect(html([row('wubby:x.mp4')])).not.toContain('Play all')
    expect(html([])).not.toContain('Play all')
  })
})

describe('focus when a row leaves', () => {
  it('stays at the same place in the list', () => {
    expect(rowToFocus(2, 5)).toBe(2)
    expect(rowToFocus(4, 4)).toBe(3)
    expect(rowToFocus(-1, 4)).toBeNull()
    expect(rowToFocus(0, 0)).toBeNull()
  })
})
