import { describe, expect, it, vi, beforeEach } from 'vitest'
import { InfiniteQueryObserver, QueryClient } from '@tanstack/react-query'
import { CHANNEL_TABS, apiTabName, channelTabFor, channelVideosOptions, youtubePlaylistOptions, isPageExpired, nextPageParam, uniqueBy } from './useChannelPaging'
import { extractorApi } from '../../../api/client'
import { QueryObserver } from '@tanstack/react-query'
import { channelQueryOptions } from '../../../hooks/index'
import type { ChannelModel, VideoModel } from '../../../types'

vi.mock('../../../api/client', async importOriginal => ({
  ...(await importOriginal<typeof import('../../../api/client')>()),
  extractorApi: { getChannelVideos: vi.fn(), getChannel: vi.fn(), getYoutubePlaylist: vi.fn() },
}))

const video = (id: string) => ({ id, title: id } as VideoModel)
const channel = (over: Partial<ChannelModel> = {}) => ({
  id: 'UC1', name: 'C', url: 'https://www.youtube.com/channel/UC1', description: '', subscriberCount: 0,
  avatarUrl: '', bannerUrl: '', service: 'youtube', videos: [video('a'), video('b')], nextPage: 't1', ...over,
}) as ChannelModel

describe('channel tabs', () => {
  it('opens the tab the address asks for, Videos otherwise', () => {
    expect(channelTabFor('playlists')).toBe('playlists')
    expect(channelTabFor('shorts')).toBe('shorts')
    expect(channelTabFor('live')).toBe('live')
    expect(channelTabFor(null)).toBe('videos')
    expect(channelTabFor('posts')).toBe('videos')
  })
  it('falls back to Videos for ?tab=shorts while Shorts are turned off', () => {
    expect(channelTabFor('shorts', true)).toBe('videos')
    expect(channelTabFor('live', true)).toBe('live')
  })
  it('lists all four tabs in YouTube order, and maps Live to the backend name', () => {
    expect(CHANNEL_TABS.map(t => t.id)).toEqual(['videos', 'shorts', 'live', 'playlists'])
    expect(apiTabName('live')).toBe('livestreams')
    expect(apiTabName('shorts')).toBe('shorts')
  })
})

describe('paging helpers', () => {
  it('stops without a token and keeps a repeated item once', () => {
    expect(nextPageParam({ nextPage: 'x' })).toBe('x')
    expect(nextPageParam({ nextPage: null })).toBeUndefined()
    expect(nextPageParam({})).toBeUndefined()
    expect(uniqueBy([[video('a'), video('b')], [video('b'), video('c')]], v => v.id).map(v => v.id)).toEqual(['a', 'b', 'c'])
  })
  it('recognises an expired token (410) only', () => {
    expect(isPageExpired({ response: { status: 410 } })).toBe(true)
    expect(isPageExpired({ response: { status: 502 } })).toBe(false)
    expect(isPageExpired(new Error('x'))).toBe(false)
  })
})

describe('channel videos paging', () => {
  beforeEach(() => vi.mocked(extractorApi.getChannelVideos).mockReset())

  it('starts from the channel first page, loads page 2, and stops at the end', async () => {
    vi.mocked(extractorApi.getChannelVideos).mockResolvedValueOnce({ videos: [video('c')], nextPage: null })
    const observer = new InfiniteQueryObserver(new QueryClient(), channelVideosOptions(channel()))

    expect(observer.getCurrentResult().data?.pages).toHaveLength(1)
    expect(observer.getCurrentResult().hasNextPage).toBe(true)
    expect(extractorApi.getChannelVideos).not.toHaveBeenCalled() // the first page came with the channel

    await observer.fetchNextPage()
    expect(extractorApi.getChannelVideos).toHaveBeenCalledWith('https://www.youtube.com/channel/UC1', 't1')
    const done = observer.getCurrentResult()
    expect(done.data?.pages.flatMap(p => p.videos.map(v => v.id))).toEqual(['a', 'b', 'c'])
    expect(done.hasNextPage).toBe(false)
  })

  it('has nothing more to load for a channel with one page', () => {
    const observer = new InfiniteQueryObserver(new QueryClient(), channelVideosOptions(channel({ nextPage: undefined })))
    expect(observer.getCurrentResult().hasNextPage).toBe(false)
  })

  it('a reloaded channel (new token) gets a new cache key', () => {
    expect(channelVideosOptions(channel({ nextPage: 't1' })).queryKey).not.toEqual(channelVideosOptions(channel({ nextPage: 't2' })).queryKey)
  })
})

describe('coming back to a channel', () => {
  it('keeps the loaded channel (and its page token) instead of refetching it', async () => {
    vi.mocked(extractorApi.getChannel).mockReset().mockResolvedValue(channel())
    const client = new QueryClient()
    const url = 'https://www.youtube.com/channel/UC1'
    const first = new QueryObserver(client, channelQueryOptions(url))
    await first.refetch()
    const unsubscribe = first.subscribe(() => {})
    unsubscribe() // leave the page
    const again = new QueryObserver(client, channelQueryOptions(url)) // come back
    const unsub2 = again.subscribe(() => {})
    await Promise.resolve()
    expect(extractorApi.getChannel).toHaveBeenCalledTimes(1)
    expect(again.getCurrentResult().isStale).toBe(false)
    unsub2()
  })
})

describe('YouTube playlist paging', () => {
  const page = (ids: string[], nextPage: string | null, title = '') => ({
    id: 'PLabc', title, uploader: 'Rick', uploaderUrl: '', thumbnailUrl: '', videoCount: 3, videos: ids.map(video), nextPage,
  })

  it('loads the header page, then page 2 in order (a repeated video stays), then stops', async () => {
    vi.mocked(extractorApi.getYoutubePlaylist).mockReset()
      .mockResolvedValueOnce(page(['a', 'b'], 't1', 'Best of'))
      .mockResolvedValueOnce(page(['b', 'c'], null))
    const observer = new InfiniteQueryObserver(new QueryClient(), youtubePlaylistOptions('PLabc'))
    await observer.fetchNextPage() // first load
    expect(extractorApi.getYoutubePlaylist).toHaveBeenLastCalledWith('PLabc', undefined)
    expect(observer.getCurrentResult().hasNextPage).toBe(true)
    await observer.fetchNextPage()
    expect(extractorApi.getYoutubePlaylist).toHaveBeenLastCalledWith('PLabc', 't1')
    const done = observer.getCurrentResult()
    expect(done.data?.pages[0].title).toBe('Best of')
    expect(done.data?.pages.flatMap(p => p.videos.map(v => v.id))).toEqual(['a', 'b', 'b', 'c'])
    expect(done.hasNextPage).toBe(false)
  })

  it('does nothing without an id', () => {
    expect(youtubePlaylistOptions('').enabled).toBe(false)
  })
})
