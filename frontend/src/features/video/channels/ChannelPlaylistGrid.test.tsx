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
  it('always shows all four tabs, with the current one selected', () => {
    const html = renderToStaticMarkup(<ChannelTabs tab="playlists" onChange={() => {}} />)
    expect(html).toMatch(/aria-selected="true"[^>]*>Playlists</)
    for (const name of ['Videos', 'Shorts', 'Live']) expect(html).toMatch(new RegExp(`aria-selected="false"[^>]*>${name}<`))
    expect(html.match(/role="tab"/g)).toHaveLength(4)
  })
  it('drops the Shorts tab when Shorts are turned off', () => {
    const html = renderToStaticMarkup(<ChannelTabs tab="videos" hideShorts onChange={() => {}} />)
    expect(html).not.toContain('Shorts')
    expect(html.match(/role="tab"/g)).toHaveLength(3)
  })
})
