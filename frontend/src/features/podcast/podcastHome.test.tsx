import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { EpisodeCompactRow, type EpisodeCompactRowProps } from './EpisodeCompactRow'
import { EpisodeMenuItems } from './PodcastParts'
import { QuickTile } from '../../music/HomeParts'
import Music from '../../pages/Music'

vi.mock('../../music/useYourLibrary', () => ({
  useYourLibrary: () => ({
    items: [{ key: 'pod1', kind: 'podcast', title: 'A Show', subtitle: '', covers: [], to: '/music/podcast/1', addedAt: 0, download: null, pinned: false }],
    loading: false, downloading: null, downloadProgress: 0,
  }),
}))

const episode = { videoId: 'v', title: 'Ep', thumbnailUrl: '', durationSeconds: 3120 }
const row = (extra: Partial<EpisodeCompactRowProps>) => renderToStaticMarkup(
  <EpisodeCompactRow episode={episode} showTitle="A Show" cover="" state={{ state: 'new' }} current={false} playing={false}
    onPlay={() => {}} {...extra} />)
const page = (at: string) => renderToStaticMarkup(
  <QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={[at]}><Music /></MemoryRouter></QueryClientProvider>)

describe('compact episode row', () => {
  it('shows a new episode with its date and length', () => {
    const html = row({ isNew: true, dateText: 'Today' })
    expect(html).toContain('New episode')
    expect(html).toContain(' · Today · 52 min')
    expect(html).toContain('aria-label="Play Ep"')
  })
  it('shows the time left and the publisher mark', () => {
    const html = row({ state: { state: 'progress', leftSeconds: 2280, fraction: 0.3 }, episode: { ...episode, audioSource: 'publisher' } })
    expect(html).toContain('38 min left')
    expect(html).toContain('width:30%')
    expect(html).toContain('publisher-badge')
  })
  it('turns the current title red and offers pause', () => {
    const html = row({ current: true, playing: true })
    expect(html).toContain('text-red-400')
    expect(html).toContain('aria-label="Pause Ep"')
  })
  it('has "Go to show" only when it can go there', () => {
    const menu = (go?: () => void) => renderToStaticMarkup(
      <EpisodeMenuItems played={false} download={{ state: 'none' }} canDownload onGoToShow={go} onPick={() => {}} />)
    expect(menu(() => {})).toContain('Go to show')
    expect(menu()).not.toContain('Go to show')
  })
})

describe('Music Home chips', () => {
  const picked = (html: string) => [...html.matchAll(/aria-current="page"[^>]*>([^<]+)</g)].map(m => m[1])
  it('picks one chip from the address', () => {
    expect(picked(page('/music'))).toEqual(['All'])
    expect(picked(page('/music?show=music'))).toEqual(['Music'])
    expect(picked(page('/music?show=podcasts'))).toEqual(['Podcasts'])
  })
  it('keeps podcast tiles off the Music chip', () => {
    expect(page('/music')).toContain('A Show')
    expect(page('/music?show=music')).not.toContain('A Show')
  })
  it('gives a podcast tile no play button', () => {
    const html = renderToStaticMarkup(<MemoryRouter><QuickTile item={{
      key: 'pod1', kind: 'podcast', title: 'A Show', subtitle: '', covers: [], to: '/music/podcast/1', addedAt: 0, download: null, pinned: false,
    }} /></MemoryRouter>)
    expect(html).not.toContain('aria-label="Play A Show"')
  })
})
