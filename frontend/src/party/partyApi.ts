import { api } from '../api/client'
import type { PartyItem, PartyNotice, PartyView } from './types'

export type PartyAction = 'play' | 'pause' | 'seek' | 'speed'

export interface PartyReport { rev: number; status: 'loading' | 'ready' | 'playing' | 'away'; position: number }

/** While a request is under way the player doesn't follow the party, so it isn't waited for as long as others */
const PLAYBACK_TIMEOUT_MS = 8_000
const post = (path: string, body: object, timeout?: number) =>
  api.post<PartyView>(path, body, timeout ? { timeout } : undefined).then(r => r.data)
const at = (id: string, what: string) => `/party/${encodeURIComponent(id)}/${what}`

export const partyApi = {
  overview: (deviceId: string) =>
    api.get<PartyNotice & { serverTime: number }>('/party', { params: { deviceId } }).then(r => r.data),
  time: () => api.get<{ serverTime: number }>('/party/time').then(r => r.data),
  start: (deviceId: string, item: PartyItem, position: number) => post('/party', { deviceId, item, position }),
  join: (id: string, deviceId: string) => post(at(id, 'join'), { deviceId }),
  leave: (id: string, deviceId: string) => post(at(id, 'leave'), { deviceId }),
  end: (id: string, deviceId: string) => post(at(id, 'end'), { deviceId }),
  video: (id: string, deviceId: string, item: PartyItem, from: string) =>
    post(at(id, 'video'), { deviceId, item, from }, PLAYBACK_TIMEOUT_MS),
  do: (id: string, deviceId: string, action: PartyAction, extra: { position?: number; speed?: number }) =>
    post(at(id, 'do'), { deviceId, action, ...extra }, PLAYBACK_TIMEOUT_MS),
  report: (id: string, deviceId: string, report: PartyReport) => post(at(id, 'report'), { deviceId, ...report }, PLAYBACK_TIMEOUT_MS),
}
