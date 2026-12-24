import { api } from '../../api/client'
import type { ArchiveSourceModel, ArchiveVodModel, ArchivePlayModel } from './types'

/** Path of a VOD key below /archive/<source>/play/: keeps the slashes, encodes each part */
export const archiveKeyPath = (key: string) => key.split('/').map(encodeURIComponent).join('/')

export const archiveApi = {
  sources: () =>
    api.get<ArchiveSourceModel[]>('/archive/sources').then(r => r.data),

  vods: (source: string) =>
    api.get<ArchiveVodModel[]>(`/archive/${encodeURIComponent(source)}/vods`).then(r => r.data),

  /** The video link for a VOD (24 h); refresh = ask for a new one after it expired */
  play: (source: string, key: string, refresh = false) =>
    api.get<ArchivePlayModel>(`/archive/${encodeURIComponent(source)}/play/${archiveKeyPath(key)}`, {
      params: refresh ? { refresh: 1 } : undefined,
    }).then(r => r.data),
}
