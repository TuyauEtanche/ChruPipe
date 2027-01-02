/** Movies & TV: what the server answers (MovieModels.kt) and the calls that ask */
import { useQuery } from '@tanstack/react-query'
import { api } from '../../api/client'

export interface MovieRow { addon: number; addonName: string; type: string; list: string; name: string }
export interface MovieTitle { id: string; type: string; name: string; poster?: string | null; releaseInfo?: string | null }
export interface MovieTitles { titles: MovieTitle[]; nextSkip?: number | null; incomplete?: boolean }
export interface MovieEpisode {
  id: string; season: number; episode: number
  name?: string | null; released?: string | null; overview?: string | null; picture?: string | null
}
export interface MovieDetails {
  id: string; type: string; name: string
  poster?: string | null; background?: string | null; logo?: string | null; description?: string | null
  releaseInfo?: string | null; runtime?: string | null; rating?: string | null
  genres?: string[]; cast?: string[]; director?: string[]
  episodes?: MovieEpisode[]
  free?: { why: string; link: string } | null
}
export interface MovieSource { id: string; label: string; kind: 'direct' | 'convert'; addon?: number; size?: number | null; other?: boolean; subtitles?: boolean }
export interface MovieLink { name: string; host: string; url: string }
export interface MovieSources { sources?: MovieSource[]; links?: MovieLink[]; videos?: string[]; incomplete?: boolean }
export interface PlayAnswer { ticket: string; kind: string; sourceId: string; label: string }

export interface AddonListSummary { type: string; id: string; name: string; onHome: boolean }
export interface AddonSummary {
  id: number; name: string; host: string; offers: string[]; lists: AddonListSummary[]
  enabled: boolean; freeOnly: boolean; position: number; checkedAt: number; builtIn?: boolean
}
export interface ProfileAddons {
  personalAllowed: boolean; personalFreeOnly: boolean
  server: { name: string; offers: string[] }[]
  own: AddonSummary[]
}
export interface AddonPreview { name: string; offers: string[] }
export interface MovieSettings { personalAllowed: boolean; personalFreeOnly: boolean }
export interface AddonChange { enabled?: boolean; position?: number; freeOnly?: boolean; homeLists?: { type: string; id: string }[] }

const part = encodeURIComponent
const addonsUrl = (everyone: boolean) => everyone ? '/admin/movies/addons' : '/movies/addons'

export const moviesApi = {
  rows: () => api.get<MovieRow[]>('/movies/rows').then(r => r.data),
  row: (row: Pick<MovieRow, 'addon' | 'type' | 'list'>, skip = 0) =>
    api.get<MovieTitles>(`/movies/rows/${row.addon}/${part(row.type)}/${part(row.list)}`, { params: skip ? { skip } : {} }).then(r => r.data),
  search: (q: string) => api.get<MovieTitles>('/movies/search', { params: { q } }).then(r => r.data),
  details: (type: string, id: string) => api.get<MovieDetails>(`/movies/title/${part(type)}/${part(id)}`).then(r => r.data),
  sources: (type: string, videoId: string) => api.get<MovieSources>(`/movies/sources/${part(type)}/${part(videoId)}`).then(r => r.data),
  play: (type: string, videoId: string, sourceId?: string) =>
    api.post<PlayAnswer>('/movies/play', { type, videoId, sourceId }).then(r => r.data),
  fileUrl: (ticket: string) => `/api/movies/file/${ticket}`,

  addons: () => api.get<ProfileAddons>('/movies/addons').then(r => r.data),
  adminAddons: () => api.get<AddonSummary[]>('/admin/movies/addons').then(r => r.data),
  /** What the add-on says it is; nothing is saved */
  preview: (everyone: boolean, address: string) =>
    api.post<AddonPreview>(addonsUrl(everyone), { address, preview: true }).then(r => r.data),
  add: (everyone: boolean, address: string) => api.post<AddonSummary>(addonsUrl(everyone), { address }).then(r => r.data),
  change: (everyone: boolean, id: number, change: AddonChange) =>
    api.put<AddonSummary>(`${everyone ? '/admin' : ''}/movies/addons/${id}`, change).then(r => r.data),
  remove: (everyone: boolean, id: number) => api.delete(`${everyone ? '/admin' : ''}/movies/addons/${id}`),
  settings: () => api.get<MovieSettings>('/admin/movies/settings').then(r => r.data),
  saveSettings: (settings: MovieSettings) => api.put<MovieSettings>('/admin/movies/settings', settings).then(r => r.data),
}

// Queries start with ['movies'], so switching the side off drops them all (ShownSides)
const KEPT = 5 * 60_000

/** The row numbers of this profile's own add-ons, to mark what comes from them "Yours" */
export function useOwnAddons(): Set<number> {
  const { data } = useQuery({ queryKey: ['movies', 'addons'], queryFn: moviesApi.addons, staleTime: KEPT })
  return new Set(data?.own?.map(a => a.id))
}

export const useMovieRows = () => useQuery({ queryKey: ['movies', 'rows'], queryFn: moviesApi.rows, staleTime: KEPT })
export const useMovieRow = (row: MovieRow) =>
  useQuery({ queryKey: ['movies', 'row', row.addon, row.type, row.list], queryFn: () => moviesApi.row(row), staleTime: KEPT })
export const useMovieSearch = (q: string) =>
  useQuery({ queryKey: ['movies', 'search', q], queryFn: () => moviesApi.search(q), enabled: q.length > 0, staleTime: KEPT })
export const useMovieDetails = (type: string, id: string) =>
  useQuery({ queryKey: ['movies', 'title', type, id], queryFn: () => moviesApi.details(type, id), staleTime: KEPT })
export const useMovieSources = (type: string, videoId: string | undefined) =>
  useQuery({
    queryKey: ['movies', 'sources', type, videoId],
    queryFn: () => moviesApi.sources(type, videoId!),
    enabled: !!videoId,
    staleTime: KEPT,
  })
