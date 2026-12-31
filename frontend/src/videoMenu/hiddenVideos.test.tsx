/// <reference types="vite/client" />
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { hiddenVideoApi } from '../api/client'
import { hideMessage, useSnackbar } from '../components/ui/snackbarStore'
import { useAppStore } from '../store/useAppStore'
import type { VideoModel } from '../types'
import { HiddenVideosList } from './HiddenVideosSettings'
import { HIDDEN_IDS_KEY, hideVideo, idsSettled, showInSuggestionsAgain, useSuggestedVideos, withoutHidden } from './hiddenVideos'
import home from '../features/video/home/Home.tsx?raw'
import feed from '../features/video/channels/Feed.tsx?raw'
import popular from '../features/video/popular/Popular.tsx?raw'
import upNext from '../features/video/watch/useUpNext.ts?raw'
import search from '../features/video/Search.tsx?raw'
import channel from '../features/video/channels/Channel.tsx?raw'
import youtubePlaylist from '../features/video/channels/YoutubePlaylist.tsx?raw'
import grid from '../components/video/VideoGrid.tsx?raw'

const video = (id: string, extra: Partial<VideoModel> = {}) => ({ id, title: id, uploader: 'U', thumbnailUrl: '', duration: 60, service: 'youtube', ...extra } as VideoModel)

let client: QueryClient
const cached = () => client.getQueryData<string[]>(HIDDEN_IDS_KEY)
const message = () => useSnackbar.getState().message

beforeEach(() => {
  client = new QueryClient()
  client.setQueryData(HIDDEN_IDS_KEY, ['old'])
  vi.spyOn(hiddenVideoApi, 'hide').mockResolvedValue(undefined)
  vi.spyOn(hiddenVideoApi, 'unhide').mockResolvedValue(undefined)
})
afterEach(() => { hideMessage(); vi.restoreAllMocks() })

describe('hiding a video', () => {
  it('takes it off at once and offers an Undo that needs no card or menu', async () => {
    let finish = () => {}
    vi.mocked(hiddenVideoApi.hide).mockImplementation(() => new Promise<undefined>(resolve => { finish = () => resolve(undefined) }))
    const done = hideVideo(client, video('a'))
    await vi.waitFor(() => expect(cached()).toEqual(['old', 'a']))
    finish()
    await done
    expect(message()?.text).toBe('Video hidden')
    await (message()!.action!.run() as unknown as Promise<void>)
    expect(hiddenVideoApi.unhide).toHaveBeenCalledWith('a')
    expect(cached()).toEqual(['old'])
  })

  it('says so when the menu shows it in suggestions again, or could not', async () => {
    await showInSuggestionsAgain(client, 'old')
    expect(cached()).toEqual([])
    expect(message()?.text).toBe('Video can be suggested again')
    vi.mocked(hiddenVideoApi.unhide).mockRejectedValue(new Error('down'))
    await showInSuggestionsAgain(client, 'x')
    expect(message()?.text).not.toBe('Video can be suggested again')
  })

  it('puts the card back when the server refuses', async () => {
    vi.mocked(hiddenVideoApi.hide).mockRejectedValue(new Error('down'))
    await hideVideo(client, video('a'))
    expect(cached()).toEqual(['old'])
    expect(message()?.action).toBeUndefined()
  })
})

describe('suggestion screens', () => {
  function Ids({ videos }: { videos: VideoModel[] }) {
    return <>{useSuggestedVideos(videos).videos.map(v => v.id).join()}</>
  }
  const shown = (videos: VideoModel[]) => renderToStaticMarkup(<QueryClientProvider client={client}><Ids videos={videos} /></QueryClientProvider>)

  it('show a video only if every filter allows it', () => {
    useAppStore.setState({ hideShorts: true, hideMembersOnly: true })
    expect(shown([video('a'), video('old'), video('short', { isShort: true }), video('paid', { isMembersOnly: true })])).toBe('a')
    useAppStore.setState({ hideShorts: false, hideMembersOnly: false })
    expect(withoutHidden([video('a'), video('old')], new Set())).toHaveLength(2)
  })

  it('wait for the hidden list, but not for one that cannot be had', () => {
    expect(idsSettled({ isError: false, fetchStatus: 'fetching' })).toBe(false)
    expect(idsSettled({ isError: true, fetchStatus: 'idle' })).toBe(true)
    expect(idsSettled({ isError: false, fetchStatus: 'paused' })).toBe(true)
  })

  it('are the only ones that filter', () => {
    for (const page of [home, feed, popular]) {
      expect(page).toContain('useSuggestedVideos(')
      expect(page).toMatch(/<VideoGrid[^>]* suggestion /)
    }
    expect(upNext).toContain('hidden: hiddenIds')
    for (const page of [search, channel, youtubePlaylist, grid]) expect(page).not.toContain('hiddenVideos')
  })

  it('leave Home judging what is new by every loaded video', () => {
    expect(home).toContain('useHomeRefresh(root, status?.lastRefreshAt, videos, refetch)')
  })
})

describe('Settings list of hidden videos', () => {
  const html = (n: number) => renderToStaticMarkup(<HiddenVideosList onShow={() => {}}
    videos={Array.from({ length: n }, (_, i) => ({ videoId: `v${i}`, title: `Title ${i}`, uploader: 'U', thumbnailUrl: '', hiddenAt: i }))} />)

  it('shows 50 at first, then asks', () => {
    expect(html(0)).toContain('None.')
    expect(html(50)).not.toContain('Show more')
    expect(html(51)).toContain('Show more')
    expect(html(51)).not.toContain('Title 50<')
  })
})
