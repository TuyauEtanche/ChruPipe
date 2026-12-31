/**
 * Per-profile, per-device choices for podcast shows (localStorage, never sent to the server):
 * "download new episodes automatically" and the episode filter/sort of each show.
 */
import { useSyncExternalStore } from 'react'
import { useOfflineStore } from '../../offline/useOfflineStore'
import { DEFAULT_VIEW, parseView, type EpisodeView } from './podcastEpisodes'

const listeners = new Set<() => void>()
const changed = () => listeners.forEach(l => l())
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }

const autoKey = (owner: number) => `chrupipe:podcast-auto:${owner}`
const viewKey = (owner: number) => `chrupipe:podcast-view:${owner}`

function readMap(key: string): Record<string, unknown> {
  try {
    const raw = JSON.parse(localStorage.getItem(key) ?? '{}')
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {}
  } catch { return {} }
}

function writeMap(key: string, map: Record<string, unknown>) {
  try { localStorage.setItem(key, JSON.stringify(map)) } catch { /* private window */ }
  changed()
}

/** Show ids with "download new episodes" on, for this profile on this device */
export function autoDownloadShows(owner: number | null = useOfflineStore.getState().owner): number[] {
  if (owner == null) return []
  return Object.entries(readMap(autoKey(owner))).filter(([, v]) => v === true).map(([k]) => Number(k)).filter(Number.isInteger)
}

export function isAutoDownload(showId: number, owner: number | null = useOfflineStore.getState().owner): boolean {
  return owner != null && readMap(autoKey(owner))[String(showId)] === true
}

export function setAutoDownload(showId: number, on: boolean, owner: number | null = useOfflineStore.getState().owner) {
  if (owner == null) return
  const map = readMap(autoKey(owner))
  if (on) map[String(showId)] = true
  else delete map[String(showId)]
  writeMap(autoKey(owner), map)
}

export function useAutoDownload(showId: number): boolean {
  const owner = useOfflineStore(s => s.owner)
  return useSyncExternalStore(subscribe, () => isAutoDownload(showId, owner))
}

export function getView(showId: number, owner: number | null = useOfflineStore.getState().owner): EpisodeView {
  if (owner == null) return DEFAULT_VIEW
  return parseView(readMap(viewKey(owner))[String(showId)])
}

export function setView(showId: number, view: EpisodeView, owner: number | null = useOfflineStore.getState().owner) {
  if (owner == null) return
  const map = readMap(viewKey(owner))
  map[String(showId)] = view
  writeMap(viewKey(owner), map)
}

/** The remembered view; a string snapshot keeps useSyncExternalStore from re-rendering on every read */
export function useEpisodeView(showId: number): [EpisodeView, (v: EpisodeView) => void] {
  const owner = useOfflineStore(s => s.owner)
  const snap = useSyncExternalStore(subscribe, () => JSON.stringify(getView(showId, owner)))
  return [JSON.parse(snap) as EpisodeView, v => setView(showId, v, owner)]
}
