import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient } from '@tanstack/react-query'
import { playlistApi } from '../../api/client'
import { createAndAdd, togglePlaylist } from './playlistActions'

const video = { videoId: 'abc', title: 'T', uploader: 'U', thumbnailUrl: '', duration: 10 }
const list = { id: 3, name: 'Road trip' }
const client = new QueryClient()

beforeEach(() => {
  vi.spyOn(playlistApi, 'addVideo').mockResolvedValue({} as never)
  vi.spyOn(playlistApi, 'removeVideo').mockResolvedValue({} as never)
  vi.spyOn(playlistApi, 'create').mockResolvedValue({ id: 9 })
  vi.spyOn(client, 'invalidateQueries')
})
afterEach(() => { vi.restoreAllMocks() })

describe('togglePlaylist', () => {
  it('adds to an unchecked playlist and refreshes the counts and checks', async () => {
    expect(await togglePlaylist(client, list, [], video)).toEqual({ text: 'Added to Road trip' })
    expect(playlistApi.addVideo).toHaveBeenCalledWith(3, video)
    expect(client.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['playlist', 3] })
    expect(client.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['playlists'] })
  })

  it('removes every entry of a checked one, duplicates too', async () => {
    expect(await togglePlaylist(client, list, [4, 7], video)).toEqual({ text: 'Removed from Road trip' })
    expect(vi.mocked(playlistApi.removeVideo).mock.calls).toEqual([[3, 4], [3, 7]])
    expect(playlistApi.addVideo).not.toHaveBeenCalled()
  })

  it('reports a failure in words and still reads the truth again', async () => {
    vi.mocked(playlistApi.addVideo).mockRejectedValue({ isAxiosError: true, response: { data: { error: 'Playlist not found' } } })
    expect(await togglePlaylist(client, list, [], video)).toEqual({ text: 'Playlist not found', error: true })
    expect(client.invalidateQueries).toHaveBeenCalled()
  })
})

describe('createAndAdd', () => {
  it('adds the video to the new playlist', async () => {
    expect(await createAndAdd(client, 'New one', video)).toEqual({ text: 'Added to New one', created: true })
    expect(playlistApi.create).toHaveBeenCalledWith({ name: 'New one' })
    expect(playlistApi.addVideo).toHaveBeenCalledWith(9, video)
  })

  it('says the playlist exists when only adding failed, so the form closes and makes no second one', async () => {
    vi.mocked(playlistApi.addVideo).mockRejectedValue(new Error('down'))
    expect(await createAndAdd(client, 'New one', video)).toMatchObject({ error: true, created: true })
  })

  it('adds nothing when the playlist cannot be made', async () => {
    vi.mocked(playlistApi.create).mockRejectedValue(new Error('down'))
    const result = await createAndAdd(client, 'New one', video)
    expect(result.error).toBe(true)
    expect(result.created).toBeUndefined()
    expect(playlistApi.addVideo).not.toHaveBeenCalled()
  })
})
