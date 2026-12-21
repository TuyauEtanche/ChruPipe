import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import VideoCard from './VideoCard'
import type { VideoModel } from '../../types'

const base = { id: 'abc', title: 'T', uploader: 'Some Channel', uploaderUrl: 'https://www.youtube.com/channel/UC1', duration: 0, viewCount: 0, uploadDate: '', thumbnailUrl: '', isLive: false, url: 'https://www.youtube.com/watch?v=abc', service: 'youtube' } as VideoModel
const html = (v: VideoModel) => renderToStaticMarkup(
  <QueryClientProvider client={new QueryClient()}><MemoryRouter><VideoCard video={v} /></MemoryRouter></QueryClientProvider>,
)

describe('video card author name', () => {
  it('links to the channel page', () => {
    expect(html(base)).toContain('href="/channel?url=https%3A%2F%2Fwww.youtube.com%2Fchannel%2FUC1"')
  })
  it('is plain text when the channel is unknown', () => {
    expect(html({ ...base, uploaderUrl: '' })).not.toContain('/channel?url=')
  })
})
