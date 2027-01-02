/** /admin/status: what the server answers (StatusRoutes.kt) and the words for it */
import { api } from '../../api/client'

export interface ServerStatus {
  state: 'fine' | 'busy' | 'struggling' | 'unknown'
  reason: 'processor' | 'disk' | 'memory' | 'space' | null
  playingOthers: number
  preparing: number
  saving: number
  processorPercent: number | null
  memoryUsedPercent: number | null
  diskWaitPercent: number | null
  diskUsedPercent: number | null
}

export const statusApi = {
  read: () => api.get<ServerStatus>('/admin/status', { timeout: 10_000 }).then(r => r.data),
}

const TITLES = { fine: 'Running fine', busy: 'Busy, but keeping up', struggling: 'Struggling', unknown: "Can't tell" }

const REASONS = {
  processor: {
    busy: 'The processor is working hard, but nothing has to wait long.',
    struggling: "The processor can't keep up. Pages and videos may be slow.",
  },
  disk: {
    busy: 'The disk is busy, so some things take a little longer.',
    struggling: "The disk can't keep up. Pages may be slow or fail to load.",
  },
  memory: {
    busy: 'Memory is getting short.',
    struggling: 'Memory has almost run out. Things may be slow or stop.',
  },
  space: {
    busy: 'The disk is getting full.',
    struggling: 'The disk is almost full. Downloads and updates may fail.',
  },
}

export function verdict({ state, reason }: ServerStatus): { title: string; why: string } {
  const title = TITLES[state]
  if (state === 'unknown') return { title, why: "Some numbers aren't available on this server." }
  if (state === 'fine' || !reason) return { title, why: 'Nothing has to wait.' }
  return { title, why: REASONS[reason][state] }
}

export function inUse({ playingOthers: n, preparing, saving }: ServerStatus): { title: string; restart: string } {
  if (n === 0) {
    return {
      title: 'Nobody else is playing anything',
      restart: preparing || saving ? 'A restart would interrupt the work below.' : 'A good moment to restart or update.',
    }
  }
  const title = n === 1 ? '1 other person is playing something' : `${n} other people are playing something`
  return { title, restart: 'A restart would interrupt them.' }
}
