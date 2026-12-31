import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MutationObserver, QueryClient } from '@tanstack/react-query'
import SnackbarView from '../components/ui/SnackbarView'
import { coveredByPlayer } from '../components/ui/Snackbar'
import { hideMessage, showMessage, useSnackbar } from '../components/ui/snackbarStore'
import { likeWithMessage } from './likeWithMessage'
import { LIKES_KEY, likeMutationOptions } from '../features/music/library'
import { musicApi } from '../api/client'
import { startRadioWithMessage } from './PlayerMenu'
import { startRadio } from './player'
import type { MusicTrack } from '../types'

const state = vi.hoisted(() => ({ radioLoading: false }))
const picker = vi.hoisted(() => vi.fn())

vi.mock('./player', () => ({ startRadio: vi.fn(), finishEpisode: vi.fn(), setNowPlayingOpen: vi.fn() }))
vi.mock('./useMusicStore', () => ({ useMusicStore: { getState: () => state }, selectCurrentTrack: () => null }))
vi.mock('../features/music/library', async importOriginal => ({ ...await importOriginal<object>(), addToMusicPlaylist: picker }))

const song = (id: string) => ({ id, title: id, artist: 'A', duration: 60, thumbnailUrl: '' }) as MusicTrack
const message = () => useSnackbar.getState().message
const deferred = () => { let done!: () => void; const promise = new Promise<void>(r => { done = r }); return { promise, done } }

beforeEach(() => { hideMessage(); picker.mockClear(); state.radioLoading = false })
afterEach(() => vi.restoreAllMocks())

describe('a message with one button', () => {
  it('shows the label and runs the action; Undo works as before', () => {
    const run = vi.fn()
    showMessage('Done', { action: { label: 'Add to playlist', run } })
    // The server renderer reads a store's first state, so look at what the view is given
    expect(message()?.action?.label).toBe('Add to playlist')
    message()!.action!.run()
    expect(run).toHaveBeenCalled()
    showMessage('Marked', { undo: run })
    expect(message()?.action?.label).toBe('Undo')
    showMessage('Plain')
    expect(message()).toMatchObject({ text: 'Plain', action: undefined })
  })

  it('keeps its live region in the page with nothing to say', () => {
    expect(renderToStaticMarkup(<SnackbarView className="top-2" />)).toContain('role="status"')
  })

  it("is the player's to show while the player covers the app", () => {
    expect(coveredByPlayer(true, true, true, false)).toBe(true)   // phone, Music
    expect(coveredByPlayer(true, true, false, true)).toBe(true)   // Videos on a wide screen
    expect(coveredByPlayer(true, true, true, true)).toBe(false)   // Music on a wide screen: the full-screen view
    expect(coveredByPlayer(false, true, false, false)).toBe(false)
    expect(coveredByPlayer(true, false, false, false)).toBe(false)
  })
})

describe('the heart in the player', () => {
  it('offers the picker for the song that was liked', async () => {
    await likeWithMessage(async () => {}, song('a'), true)
    expect(message()?.text).toBe('Added to Liked songs')
    message()!.action!.run()
    expect(picker).toHaveBeenCalledWith([song('a')])
  })

  it('says why it could not', async () => {
    await likeWithMessage(async () => { throw new Error('x') }, song('a'), true)
    expect(message()?.text).toBe("Couldn't change Liked songs")
    expect(message()?.action).toBeUndefined()
  })

  it('a like then a quick unlike ends with the unlike, however late the first answer is', async () => {
    const first = deferred()
    const second = deferred()
    const like = likeWithMessage(() => first.promise, song('a'), true)
    const unlike = likeWithMessage(() => second.promise, song('a'), false)
    second.done()
    await unlike
    first.done()
    await like
    expect(message()?.text).toBe('Removed from Liked songs')
    expect(message()?.action).toBeUndefined()
  })

  it.each([['loaded', [song('z')]], ['not loaded yet', undefined]])('a refused like puts the heart back (list %s)', async (_, list) => {
    const qc = new QueryClient()
    if (list) qc.setQueryData(LIKES_KEY, list)
    vi.spyOn(musicApi, 'like').mockRejectedValue(new Error('no'))
    const observer = new MutationObserver(qc, likeMutationOptions(qc))
    await expect(observer.mutate({ track: song('a'), liked: true })).rejects.toThrow()
    expect((qc.getQueryData<MusicTrack[]>(LIKES_KEY) ?? []).some(t => t.id === 'a')).toBe(false)
  })
})

describe('Start radio from the menu', () => {
  it.each([[3, 'Similar songs added to the queue'], [0, "Couldn't find similar songs right now"]])('says what happened (%i added)', async (n, text) => {
    vi.mocked(startRadio).mockResolvedValueOnce(n)
    const done = startRadioWithMessage(song('a'))
    expect(message()?.text).toBe('Finding similar songs…')
    await done
    expect(message()?.text).toBe(text)
  })

  it('does nothing while one is already being fetched', async () => {
    state.radioLoading = true
    vi.mocked(startRadio).mockClear()
    await startRadioWithMessage(song('a'))
    expect(startRadio).not.toHaveBeenCalled()
  })
})
