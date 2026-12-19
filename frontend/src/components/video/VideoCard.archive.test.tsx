import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import VideoCard from './VideoCard'
import type { VideoModel } from '../../types'

const video = { id: 'abc', title: 'Lost stream', uploader: 'U', uploaderUrl: '', duration: 0, viewCount: 0, uploadDate: '2023-06-01', thumbnailUrl: '', isLive: false, url: 'https://www.youtube.com/watch?v=abc', service: 'youtube' } as VideoModel
const html = (notOnArchive?: boolean) => renderToStaticMarkup(
  <QueryClientProvider client={new QueryClient()}><MemoryRouter><VideoCard video={video} notOnArchive={notOnArchive} /></MemoryRouter></QueryClientProvider>,
)

describe('VideoCard on the archive list', () => {
  it('shows the "Not on archive" tag only for uploads without an archive file', () => {
    expect(html(true)).toContain('Not on archive')
    expect(html()).not.toContain('Not on archive')
  })
})
