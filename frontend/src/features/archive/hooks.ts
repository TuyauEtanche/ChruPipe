import { useQuery } from '@tanstack/react-query'
import { archiveApi } from './api'

export function useArchiveSources() {
  return useQuery({
    queryKey: ['archive', 'sources'],
    queryFn: archiveApi.sources,
    staleTime: 1000 * 60 * 5,
  })
}

export const vodsQuery = (source: string) => ({
  queryKey: ['archive', 'vods', source],
  queryFn: () => archiveApi.vods(source),
  staleTime: 1000 * 60 * 5,
})

/** All of a streamer's VODs (filtering by year and text happens on the page: one request) */
export function useArchiveVods(source: string) {
  return useQuery(vodsQuery(source))
}
