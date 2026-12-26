/**
 * The Popular tab's mix and its "Don't show this" list.
 *
 * Each visit asks the server for popular videos with a seed: the same seed
 * gives the same page (so coming back from a video doesn't reshuffle it),
 * and "Show other videos" or reopening the app picks a new one.
 */
import { create } from 'zustand'
import { useMutation, useQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query'
import { popularApi, type HiddenChannel } from '../../../api/client'
import type { PopularPage, VideoModel } from '../../../types'

export const HIDDEN_KEY = ['popular-hidden'] as const

export const newSeed = () => Math.floor(Math.random() * 2 ** 31)

export const usePopularSeed = create<{ seed: number; reshuffle: () => void }>(set => ({
  seed: newSeed(),
  reshuffle: () => set(state => {
    let seed = newSeed()
    while (seed === state.seed) seed = newSeed()
    return { seed }
  }),
}))

const CHANNEL_ID = /\/channel\/(UC[A-Za-z0-9_-]{22})/

/** Same key the server uses, so any form of a channel's link matches */
export function channelKey(url: string): string {
  const trimmed = url.trim()
  const id = trimmed.match(CHANNEL_ID)
  if (id) return id[1]
  return trimmed.toLowerCase().split(/[?#]/)[0]
    .replace('://www.', '://').replace('://m.', '://')
    .replace(/\/+$/, '')
}

/** The list without that channel's videos */
export function withoutChannel(videos: VideoModel[], channelUrl: string): VideoModel[] {
  const key = channelKey(channelUrl)
  return videos.filter(v => !v.uploaderUrl || channelKey(v.uploaderUrl) !== key)
}

/** The same for every loaded page of Popular */
export function pagesWithoutChannel(data: InfiniteData<PopularPage>, channelUrl: string): InfiniteData<PopularPage> {
  return { ...data, pages: data.pages.map(page => ({ ...page, videos: withoutChannel(page.videos, channelUrl) })) }
}

/** Loaded pages as one list; a video can come twice if the server refreshed its list in between */
export function joinPages(pages: PopularPage[]): VideoModel[] {
  const seen = new Set<string>()
  return pages.flatMap(p => p.videos).filter(v => !seen.has(v.id) && !!seen.add(v.id))
}

export function useHiddenChannels() {
  return useQuery({ queryKey: HIDDEN_KEY, queryFn: popularApi.hidden, staleTime: 60_000 })
}

/** "Don't show this": the channel's videos leave the page at once, then the server remembers */
export function useHideChannel() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ channelUrl, channelName }: { channelUrl: string; channelName: string }) =>
      popularApi.hide(channelUrl, channelName),
    onMutate: ({ channelUrl, channelName }) => {
      qc.setQueriesData<InfiniteData<PopularPage>>({ queryKey: ['trending'] }, old => old && pagesWithoutChannel(old, channelUrl))
      qc.setQueryData<HiddenChannel[]>(HIDDEN_KEY, old =>
        old && [{ channelUrl, channelName, hiddenAt: Date.now() }, ...old])
    },
    onSettled: () => qc.invalidateQueries({ queryKey: HIDDEN_KEY }),
  })
}

/** Shows a hidden channel in Popular again */
export function useUnhideChannel() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (channelUrl: string) => popularApi.unhide(channelUrl),
    onMutate: channelUrl => {
      const key = channelKey(channelUrl)
      qc.setQueryData<HiddenChannel[]>(HIDDEN_KEY, old => old?.filter(c => channelKey(c.channelUrl) !== key))
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: HIDDEN_KEY })
      qc.invalidateQueries({ queryKey: ['trending'] })
    },
  })
}
