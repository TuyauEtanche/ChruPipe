import { api } from '../api/client'
import type { PartyNotice } from './types'

export const partyApi = {
  overview: (deviceId: string) =>
    api.get<PartyNotice & { serverTime: number }>('/party', { params: { deviceId } }).then(r => r.data),
  time: () => api.get<{ serverTime: number }>('/party/time').then(r => r.data),
}
