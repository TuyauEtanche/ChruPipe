import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import VideoCard from './VideoCard'
import VideoMenuButton from '../../videoMenu/VideoMenuButton'
import { useVideoMenu } from '../../videoMenu/videoMenuStore'
import type { VideoModel } from '../../types'

const video = { id: 'abc', title: 'My video', uploader: 'U', uploaderUrl: 'https://www.youtube.com/channel/UC1', duration: 60, viewCount: 0, uploadDate: '', thumbnailUrl: '', isLive: false, url: 'https://www.youtube.com/watch?v=abc', service: 'youtube' } as VideoModel

describe('the ⋮ on a video card', () => {
  it('replaces the eye, queue and hide buttons', () => {
    const html = renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient()}><MemoryRouter><VideoCard video={video} onHideChannel={() => {}} /></MemoryRouter></QueryClientProvider>,
    )
    expect(html).toContain('aria-label="More for My video"')
    expect(html).toContain('aria-haspopup="dialog"')
    expect(html.match(/<button/g)).toHaveLength(1)
  })

  it('opens the menu without opening the video', () => {
    const onHideChannel = vi.fn()
    const event = { preventDefault: vi.fn(), stopPropagation: vi.fn(), currentTarget: null }
    VideoMenuButton({ video, onHideChannel }).props.onClick(event)
    expect(event.stopPropagation).toHaveBeenCalled()
    expect(event.preventDefault).toHaveBeenCalled()
    expect(useVideoMenu.getState().target).toMatchObject({ video, onHideChannel })
  })
})
