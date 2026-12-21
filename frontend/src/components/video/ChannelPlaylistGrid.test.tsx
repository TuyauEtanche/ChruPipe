import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import ChannelPlaylistGrid from './ChannelPlaylistGrid'
import ChannelTabs from './ChannelTabs'

const list = (over = {}) => ({ id: 'PLabc', title: 'Best of', thumbnailUrl: 'https://i.ytimg.com/x.jpg', videoCount: 12, uploader: 'Rick', ...over })

describe('ChannelPlaylistGrid', () => {
  it('shows thumbnail, count overlay, title and a link to the playlist page', () => {
    const html = renderToStaticMarkup(<MemoryRouter><ChannelPlaylistGrid playlists={[list(), list({ id: 'PLone', videoCount: 1 }), list({ id: 'PLx', videoCount: -1 })]} /></MemoryRouter>)
    expect(html).toContain('href="/youtube-playlist/PLabc"')
    expect(html).toContain('12 videos')
    expect(html).toContain('1 video<')
    expect(html).toContain('Best of')
    expect(html.match(/ videos?</g)).toHaveLength(2) // an unknown count shows no overlay
  })
})

describe('ChannelTabs', () => {
  it('shows both tabs with the current one selected', () => {
    const html = renderToStaticMarkup(<ChannelTabs tab="playlists" tabs={['videos', 'playlists']} onChange={() => {}} />)
    expect(html).toMatch(/aria-selected="true"[^>]*>Playlists</)
    expect(html).toMatch(/aria-selected="false"[^>]*>Videos</)
  })
  it('shows nothing when the channel has no Playlists tab', () => {
    expect(renderToStaticMarkup(<ChannelTabs tab="videos" tabs={['videos', 'shorts']} onChange={() => {}} />)).toBe('')
    expect(renderToStaticMarkup(<ChannelTabs tab="videos" tabs={undefined} onChange={() => {}} />)).toBe('')
  })
})
