import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { channelPath, videoLibraryItems } from './videoLibrary'
import { libraryPageOf } from '../../music/yourLibrary'
import { searchLibrary, sortLibrary } from '../../../components/library/libraryItems'
import Library from './Library'
import Watchlist from './Watchlist'
import History from './History'
import Subscriptions, { exportChannels, importChannels } from '../channels/Subscriptions'
import PlaylistView from './PlaylistView'
import { useSnackbar } from '../../../components/ui/snackbarStore'
import { subscriptionApi } from '../../../api/client'
import type { PlaylistModel, SubscriptionModel } from '../../../types'

const data = vi.hoisted(() => ({
  filter: 'all' as string,
  menu: [] as string[],
  videos: [] as unknown[],
  offline: false,
}))

vi.mock('../../../components/ui/PageMenu', () => ({
  default: ({ actions }: { actions: { label: string }[] }) => { data.menu = actions.map(a => a.label); return null },
}))
vi.mock('@tanstack/react-query', async original => ({
  ...await original<typeof import('@tanstack/react-query')>(),
  useQueryClient: () => ({ invalidateQueries: () => {} }),
}))
vi.mock('../../../hooks', () => {
  const idle = { mutate: () => {}, mutateAsync: async () => {}, isPending: false }
  const query = (value: unknown) => ({ data: value, isLoading: false, isError: false, refetch: () => {} })
  return {
    usePlaylists: () => query(data.offline ? undefined : []), useSubscriptions: () => query(data.offline ? undefined : []), useWatchlist: () => query([]),
    useHistory: () => query([]), usePlaylist: () => query({ id: 1, name: 'Mine', description: '', videos: data.videos }),
    useCreatePlaylist: () => idle, useDeletePlaylist: () => idle, useClearHistory: () => idle, useDeleteHistory: () => idle,
    useRemoveFromWatchlist: () => idle, useRemoveVideoFromPlaylist: () => idle, useUnsubscribe: () => idle,
    useUnsubscribeMany: () => idle,
  }
})
vi.mock('../../../mode/useSides', () => ({ useSides: () => [] }))
vi.mock('../../../store/useAppStore', () => ({
  useAppStore: (select: (s: unknown) => unknown) =>
    select({ videoLibraryFilter: data.filter, videoLibrarySort: 'recents', videoLibraryView: 'list' }),
}))

const playlist = (id: number, name: string, createdAt: string): PlaylistModel =>
  ({ id, name, description: '', createdAt, videoCount: id })
const channel = (id: number, channelName: string, subscribedAt: string): SubscriptionModel =>
  ({ id, channelId: `C${id}`, channelName, channelUrl: `https://www.youtube.com/channel/C${id}`, avatarUrl: '', subscribedAt, service: 'youtube' })

const sources = {
  playlists: [playlist(1, 'Zoo', '2026-01-02T00:00:00Z'), playlist(2, 'Ants', '2026-01-01T00:00:00Z')],
  channels: [channel(3, 'Mole', '2026-02-01T00:00:00Z')],
  watchLaterCount: 1,
}
const titles = (items: { title: string }[]) => items.map(i => i.title)
const fixed = ['Watch later', 'History', 'On this device']

describe('the Videos Library list', () => {
  it('starts with the three fixed rows; a chip hides them', () => {
    const all = videoLibraryItems(sources, 'all')
    expect(titles(all)).toEqual([...fixed, 'Zoo', 'Ants', 'Mole'])
    expect(all[0].subtitle).toBe('1 video')
    expect(titles(videoLibraryItems(sources, 'playlists'))).toEqual(['Zoo', 'Ants'])
    expect(titles(videoLibraryItems(sources, 'channels'))).toEqual(['Mole'])
    expect(titles(videoLibraryItems({ playlists: [], channels: [] }, 'all'))).toEqual(fixed)
  })

  it('orders the rest, keeping the fixed rows first', () => {
    const all = videoLibraryItems(sources, 'all')
    expect(titles(sortLibrary(all, 'az'))).toEqual([...fixed, 'Ants', 'Mole', 'Zoo'])
    expect(titles(sortLibrary(all, 'added'))).toEqual([...fixed, 'Mole', 'Zoo', 'Ants'])
  })

  it('moves what was opened to the top of Recents, by the same address the row goes to', () => {
    const all = videoLibraryItems(sources, 'all')
    for (const item of [all[4], all[5]]) {
      const [pathname, search = ''] = item.to.split('?')
      const page = libraryPageOf(pathname, search ? `?${search}` : '')
      expect(page).toBe(item.to)
      expect(titles(sortLibrary(all, 'recents', { [page!]: Date.now() }))[3]).toBe(item.title)
    }
    expect(channelPath('https://a.b/c?d=1')).toBe('/channel?url=https%3A%2F%2Fa.b%2Fc%3Fd%3D1')
  })

  it('searches the fixed rows too', () => {
    expect(titles(searchLibrary(videoLibraryItems(sources, 'all'), 'hist'))).toEqual(['History'])
  })
})

describe('every action is still there', () => {
  const render = (node: JSX.Element) => renderToStaticMarkup(<MemoryRouter>{node}</MemoryRouter>)
  beforeEach(() => { data.filter = 'all'; data.menu = []; data.videos = [] })

  it('on the Library', () => {
    const html = render(<Library />)
    expect(html).toContain('aria-label="New playlist"')
    expect(data.menu).toEqual(['Manage channels', 'Export playlists', 'Import playlists'])
    expect(html).toContain('type="file"')
    expect(html).toContain('subscribe to a channel')
    for (const to of ['/watchlist', '/history', '/offline']) expect(html).toContain(`href="${to}"`)
    data.filter = 'channels'
    expect(render(<Library />)).toContain('href="/subscriptions"')
  })

  it('does not say you have nothing while the lists have not arrived', () => {
    data.offline = true
    const html = render(<Library />)
    data.offline = false
    expect(html).toContain('need a connection')
    expect(html).not.toContain('subscribe to a channel')
    expect(html).toContain('href="/watchlist"')
  })

  it('says when importing or exporting channels fails, and clears the file box', async () => {
    vi.spyOn(subscriptionApi, 'import').mockRejectedValue(new Error('no'))
    vi.spyOn(subscriptionApi, 'export').mockRejectedValue(new Error('no'))
    const input = { value: 'x.txt', files: [{ name: 'x.txt', text: async () => 'junk' }] }
    const imported = vi.fn()
    await importChannels(input as unknown as HTMLInputElement, false, imported)
    expect(useSnackbar.getState().message?.text).toBe('Import failed')
    expect(input.value).toBe('')
    expect(imported).not.toHaveBeenCalled()
    await exportChannels('json')
    expect(useSnackbar.getState().message?.text).toBe('Export failed')
  })

  it.each([
    ['Watch later', Watchlist, ['Export', 'Import']],
    ['History', History, ['Export', 'Import', 'Clear All']],
    ['Channels', Subscriptions, ['Export JSON', 'Export TXT', 'Import']],
  ])('on %s', (_name, Page, actions) => {
    const html = render(<Page />)
    expect(data.menu).toEqual(actions)
    expect(html).toContain('type="file"')
  })

  it('a playlist can be deleted, also when it is empty', () => {
    expect(render(<PlaylistView />)).toContain('Playlist is empty')
    expect(data.menu).toEqual(['Delete playlist'])
  })
})
