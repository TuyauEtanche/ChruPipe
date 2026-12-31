/// <reference types="vite/client" />
import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { channelKey, joinPages, pagesWithoutChannel, usePopularSeed, withoutChannel } from './hidden'
import { HiddenChannelsList } from './HiddenChannelsSettings'
import { menuEntries } from '../../../videoMenu/menuEntries'
import type { VideoModel } from '../../../types'
import popularPage from './Popular.tsx?raw'
import contentSettings from '../../../pages/settings/ContentSettings.tsx?raw'

const ID = 'UC' + '1'.repeat(22)
const video = (id: string, uploaderUrl: string): VideoModel => ({
  id, title: id, uploader: 'Some Channel', uploaderUrl, duration: 60, viewCount: 0,
  uploadDate: '', thumbnailUrl: '', url: `https://www.youtube.com/watch?v=${id}`, service: 'youtube',
} as VideoModel)

describe('channelKey', () => {
  it('matches the same channel whatever form its link takes', () => {
    expect(channelKey(`https://www.youtube.com/channel/${ID}`)).toBe(ID)
    expect(channelKey(`https://m.youtube.com/channel/${ID}/videos`)).toBe(ID)
    expect(channelKey('https://www.YouTube.com/@Someone/')).toBe('https://youtube.com/@someone')
  })
})

describe('withoutChannel', () => {
  it("removes that channel's videos at once", () => {
    const list = [video('a', `https://www.youtube.com/channel/${ID}`), video('b', 'https://www.youtube.com/channel/UCother0000000000000000a'), video('c', '')]
    expect(withoutChannel(list, `https://youtube.com/channel/${ID}`).map(v => v.id)).toEqual(['b', 'c'])
  })
})

describe('Popular pages', () => {
  const data = {
    pages: [
      { videos: [video('a', `https://www.youtube.com/channel/${ID}`), video('b', '')], nextCursor: 'x' },
      { videos: [video('b', ''), video('c', `https://m.youtube.com/channel/${ID}`)], nextCursor: null },
    ],
    pageParams: [undefined, 'x'],
  }

  it('joins pages without repeating a video', () => {
    expect(joinPages(data.pages).map(v => v.id)).toEqual(['a', 'b', 'c'])
    expect(joinPages([])).toEqual([])
  })

  it('removes a hidden channel from every loaded page', () => {
    const after = pagesWithoutChannel(data, `https://youtube.com/channel/${ID}`)
    expect(joinPages(after.pages).map(v => v.id)).toEqual(['b'])
    expect(after.pageParams).toEqual(data.pageParams)
  })
})

describe('Popular mix', () => {
  it('"Show other videos" always picks a new seed', () => {
    const before = usePopularSeed.getState().seed
    usePopularSeed.getState().reshuffle()
    expect(usePopularSeed.getState().seed).not.toBe(before)
  })

  it('asks the server with the seed and keeps it in the cache key', () => {
    expect(popularPage).toContain("queryKey: ['trending', activeService, seed]")
    expect(popularPage).toContain('getPopular(activeService, seed, pageParam)')
    expect(popularPage).toContain('onHideChannel={hideChannel}')
    expect(popularPage).toContain('Undo')
    expect(popularPage).toContain('to="/settings/content#hidden-channels"')
  })
})

describe('"Don\'t show this channel" menu entry', () => {
  const entries = (canHideChannel: boolean) => menuEntries(video('a', `https://www.youtube.com/channel/${ID}`),
    { canDownload: false, queued: false, inWatchLater: false, watched: false, canHideChannel }).map(e => e.id)
  it('is only there when the card can hide (Popular)', () => {
    expect(entries(true)).toContain('hideChannel')
    expect(entries(false)).not.toContain('hideChannel')
  })
})

describe('Settings list of hidden channels', () => {
  it('lists each channel with a way to show it again', () => {
    const html = renderToStaticMarkup(
      <HiddenChannelsList channels={[{ channelUrl: 'https://youtube.com/@x', channelName: 'Loud Channel', hiddenAt: 1 }]} onShow={() => {}} />,
    )
    expect(html).toContain('Loud Channel')
    expect(html).toContain('Show again')
    expect(renderToStaticMarkup(<HiddenChannelsList channels={[]} onShow={() => {}} />)).toContain('None.')
    expect(contentSettings).toContain('<HiddenChannelsSettings />')
  })
})
