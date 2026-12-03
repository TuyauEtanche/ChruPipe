/// <reference types="vite/client" />
import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import ChannelHeader from './ChannelHeader'
import watchPage from '../../pages/Watch.tsx?raw'

const render = (props: Partial<Parameters<typeof ChannelHeader>[0]> = {}) => renderToStaticMarkup(
  <MemoryRouter>
    <ChannelHeader name="CGP Grey" url="https://www.youtube.com/channel/UC2C" {...props}>
      <button>Subscribe</button>
    </ChannelHeader>
  </MemoryRouter>,
)

describe('ChannelHeader', () => {
  it('shows a 40px round avatar, the name in bold and the exact subscriber count', () => {
    const html = render({ avatarUrl: 'https://yt3.example/a.jpg', subscriberCount: 759_123 })
    expect(html).toMatch(/<img[^>]*class="w-10 h-10 rounded-full/)
    expect(html).toMatch(/font-semibold[^>]*><span[^>]*>CGP Grey</)
    expect(html).toContain('759K subscribers')
    expect(html).toContain('href="/channel?url=https%3A%2F%2Fwww.youtube.com%2Fchannel%2FUC2C"')
    expect(html).toContain('>Subscribe<')
  })

  it('falls back to the first letter and hides an unknown count', () => {
    const html = render({ subscriberCount: -1 })
    expect(html).not.toContain('<img')
    expect(html).toMatch(/>C<\/span>/)
    expect(html).not.toContain('subscriber')
  })

  it('marks verified channels', () => {
    expect(render({ verified: true })).toContain('aria-label="Verified"')
    expect(render()).not.toContain('aria-label="Verified"')
  })

  it('is what the watch page uses for the channel row', () => {
    expect(watchPage).toContain('<ChannelHeader')
    expect(watchPage).toContain('subscriberCount={stream.uploaderSubscriberCount}')
  })
})
