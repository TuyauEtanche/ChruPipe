/** Every streamer's VODs together: one request per streamer, shared with the streamer's own page */
import { useQueries, type UseQueryResult } from '@tanstack/react-query'
import { useArchiveSources, vodsQuery } from './hooks'
import type { ArchiveSourceModel, ArchiveVodModel } from './types'

/**
 * One list, newest first: the server's order is kept within a streamer, and
 * upload times decide between streamers.
 */
export function mergeNewest(lists: ArchiveVodModel[][]): ArchiveVodModel[] {
  const next = lists.map(() => 0)
  const time = (vod: ArchiveVodModel) => vod.video.uploadDateTimestamp ?? 0
  const merged: ArchiveVodModel[] = []
  for (;;) {
    let best = -1
    lists.forEach((list, i) => {
      if (next[i] < list.length && (best < 0 || time(list[next[i]]) > time(lists[best][next[best]]))) best = i
    })
    if (best < 0) return merged
    merged.push(lists[best][next[best]++])
  }
}

/** At module level so its answer is remembered until a list changes */
function combineLists(results: UseQueryResult<ArchiveVodModel[]>[]) {
  return {
    vods: mergeNewest(results.map(r => r.data ?? [])),
    isLoading: results.some(r => r.isLoading),
    isError: results.some(r => r.isError),
  }
}

export function useAllVods() {
  const sources = useArchiveSources()
  const lists = useQueries({ queries: (sources.data ?? []).map(source => vodsQuery(source.id)), combine: combineLists })
  return {
    sources: sources.data,
    vods: lists.vods,
    isLoading: sources.isLoading || lists.isLoading,
    isError: sources.isError || lists.isError,
  }
}

/** The archive-only details of each card */
export function vodExtras(vods: ArchiveVodModel[], sources: ArchiveSourceModel[] | undefined) {
  const byId = new Map(vods.map(v => [v.video.id, v]))
  const avatars = new Map((sources ?? []).map(s => [s.displayName, s.avatarUrl]))
  return (video: { id: string; uploader: string }) => ({
    originalTitle: byId.get(video.id)?.originalTitle, avatarUrl: avatars.get(video.uploader),
    notOnArchive: byId.get(video.id)?.notOnArchive, parts: byId.get(video.id)?.parts,
  })
}
