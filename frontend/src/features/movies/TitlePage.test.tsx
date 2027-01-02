// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import TitlePage from './TitlePage'
import MoviesSearch from './MoviesSearch'
import type { MovieSource } from './api'

const server = vi.hoisted(() => ({
  history: [] as unknown[], sources: {} as Record<string, MovieSource[]>, plays: [] as [string, string | undefined][],
}))
vi.mock('../../api/client', () => ({
  api: {
    get: async (url: string) => {
      const path = decodeURIComponent(url)
      if (path.startsWith('/movies/title/')) {
        return {
          data: {
            id: 'show', type: 'series', name: 'A Show',
            episodes: [1, 2].map(n => ({ id: `show:1:${n}`, season: 1, episode: n })),
          },
        }
      }
      if (path.startsWith('/movies/sources/')) return { data: { sources: server.sources[path.split('/').pop()!] ?? [] } }
      if (path === '/movies/search') return { data: { titles: [] } }
      return { data: { own: [] } }
    },
    post: async (_: string, body: { videoId: string; sourceId?: string }) => {
      server.plays.push([body.videoId, body.sourceId])
      return { data: { ticket: `t${server.plays.length}`, kind: 'direct', sourceId: body.sourceId, label: '' } }
    },
  },
}))
vi.mock('../../hooks', () => ({
  useHistory: () => ({ data: server.history, isFetchedAfterMount: true, isError: false }),
  useAddToHistory: () => ({ mutate: () => {} }),
  useWatchlist: () => ({ data: [] }),
  useAddToWatchlist: () => ({ mutate: () => {} }),
  useRemoveFromWatchlist: () => ({ mutate: () => {} }),
}))
vi.mock('../../components/auth/AuthGate', () => ({ useAuth: () => ({ user: { id: 1, isAdmin: false } }) }))
vi.mock('../../connect/syncedValues', () => ({ syncedValues: { useSyncedValue: () => null, set: () => {} } }))
vi.mock('../../player/video/PlayerControls', () => ({ default: () => null }))
vi.mock('../../player/lockScreen', () => ({ holdLockScreen: () => {}, releaseLockScreen: () => {} }))
vi.mock('../../utils/leader', () => ({ startPlaying: () => Promise.resolve(), stopPlaying: () => {} }))

const source = (id: string, label: string, addon: number): MovieSource => ({ id, label, addon, kind: 'direct' })
let box: HTMLDivElement
let root: Root
let address = ''

const Address = () => { address = useLocation().search; return null }
const settle = async () => {
  for (let i = 0; i < 8; i++) await act(async () => { await new Promise(r => setTimeout(r, 0)) })
}
async function open(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  await act(async () => root.render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Address />
        <Routes>
          <Route path="/movies/title/:type/:id" element={<TitlePage />} />
          <Route path="/movies/search" element={<MoviesSearch />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  ))
  await settle()
}
const button = (text: RegExp) => [...box.querySelectorAll('button')].find(b => text.test(b.textContent ?? ''))!
const press = async (text: RegExp) => { await act(async () => button(text).click()); await settle() }
const video = () => box.querySelector('video')!
const event = async (name: string) => { await act(async () => { video().dispatchEvent(new Event(name)) }); await settle() }

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  window.matchMedia = (() => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} })) as never
  server.history = []
  server.plays = []
  server.sources = {
    'show:1:1': [source('a1', '480p', 1), source('b1', '1080p', 2)],
    'show:1:2': [source('a2', '480p', 1), source('b2', '1080p', 2)],
  }
  box = document.body.appendChild(document.createElement('div'))
  root = createRoot(box)
})
afterEach(async () => {
  await act(async () => root.unmount())
  box.remove()
})

describe('a title page', () => {
  it('keeps the place when the version is changed', async () => {
    await open('/movies/title/series/show')
    await press(/^\s*Play/)
    video().currentTime = 90
    await event('timeupdate')
    await press(/1080p/)
    await press(/^\s*(Play|Resume)/)
    video().currentTime = 0
    await event('loadedmetadata')
    expect(video().currentTime).toBe(90)
  })

  it('names the episode in the address on Play, so History moving on does not move the page', async () => {
    await open('/movies/title/series/show')
    await press(/^\s*Play/)
    expect(address).toBe('?s=1&e=1')
  })

  it('goes on to the next episode with the same add-on and resolution', async () => {
    await open('/movies/title/series/show')
    await press(/1080p/)
    await press(/^\s*Play/)
    // The page meanwhile shows another episode, whose versions have other ids
    await press(/Episode 2/)
    await event('ended')
    await press(/Play now/)
    expect(server.plays[server.plays.length - 1]).toEqual(['show:1:2', 'b2'])
  })
})

describe('search', () => {
  it('has its own field for phones', async () => {
    await open('/movies/search?q=general')
    expect(box.querySelector<HTMLInputElement>('input[aria-label="Search films and shows"]')?.value).toBe('general')
  })
})
