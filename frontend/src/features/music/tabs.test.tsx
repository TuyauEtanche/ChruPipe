import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { legacySearchPath, musicTabFor } from './tabs'
import { TabBarView } from '../../components/layout/TabBar'
import { SIDES } from '../../mode/sides'
import { artistSearchPath } from './library'

describe('music tab for a page', () => {
  it('lights up Home, Search and Your Library on their pages', () => {
    expect(musicTabFor('/music')).toBe('home')
    expect(musicTabFor('/music/')).toBe('home')
    expect(musicTabFor('/music/search')).toBe('search')
    expect(musicTabFor('/music/library')).toBe('library')
  })
  it('counts liked songs, your playlists and "On this device" as the library', () => {
    expect(musicTabFor('/music/liked')).toBe('library')
    expect(musicTabFor('/music/playlist/3')).toBe('library')
    expect(musicTabFor('/offline')).toBe('library')
  })
  it('lights up nothing on artist and album pages', () => {
    expect(musicTabFor('/music/artist/UC123')).toBeNull()
    expect(musicTabFor('/music/collection')).toBeNull()
    expect(musicTabFor('/settings')).toBeNull()
  })
})

describe('older search links', () => {
  it('move to the Search tab, keeping the search', () => {
    expect(legacySearchPath('?type=albums&q=neon')).toBe('/music/search?type=albums&q=neon')
  })
  it('leave the Music home alone without a search', () => {
    expect(legacySearchPath('')).toBeNull()
    expect(legacySearchPath('?q=%20')).toBeNull()
  })
  it('artist names without a page search on the Search tab', () => {
    expect(artistSearchPath('Neon Coast')).toBe('/music/search?type=songs&q=Neon%20Coast')
  })
})

describe('tab bar', () => {
  const music = SIDES.find(side => side.id === 'music')!
  const render = (pathname: string) => renderToStaticMarkup(
    <MemoryRouter><TabBarView label={music.label} tabs={music.tabs} pathname={pathname} onCreate={() => {}} /></MemoryRouter>,
  )
  it('has Home, Search, Your Library and Create', () => {
    const html = render('/music')
    for (const label of ['Home', 'Search', 'Your Library', 'Create']) expect(html).toContain(`>${label}<`)
    expect(html).toContain('aria-label="Music tabs"')
    expect(html).toContain('href="/music/search"')
    expect(html).toContain('href="/music/library"')
  })
  it('marks only the current tab', () => {
    const html = render('/music/liked')
    expect(html.match(/aria-current="page"/g)).toHaveLength(1)
    expect(html).toMatch(/aria-current="page"[^>]*href="\/music\/library"|href="\/music\/library"[^>]*aria-current="page"/)
  })
  it('marks nothing on artist and album pages', () => {
    expect(render('/music/collection')).not.toContain('aria-current')
  })
})
