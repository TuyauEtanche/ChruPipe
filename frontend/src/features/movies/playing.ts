/** What to do when a version won't play, and which version the next episode uses */
import type { MovieSource } from './api'

export interface Attempts {
  /** A new ticket was already asked for this version since it last played */
  renewed: boolean
  /** Another version was already tried since something last played */
  switched: boolean
}

export const freshAttempts = (): Attempts => ({ renewed: false, switched: false })

export type Recovery = { action: 'renew' | 'next'; sourceId: string } | { action: 'give-up' }

/** One new ticket for the same version, then the next direct one, once; never a loop */
export function recovery(attempts: Attempts, sources: MovieSource[], current: string): Recovery {
  if (!attempts.renewed) return { action: 'renew', sourceId: current }
  const direct = sources.filter(s => s.kind === 'direct' && !s.other)
  const next = direct[direct.findIndex(s => s.id === current) + 1] ?? direct.find(s => s.id !== current)
  return !attempts.switched && next && next.id !== current ? { action: 'next', sourceId: next.id } : { action: 'give-up' }
}

const resolution = (label: string) => /\b(2160|1440|1080|720|576|480|360)p\b/i.exec(label)?.[1] ?? null

/** The same add-on and resolution if there is one, else the first that plays */
export function matchingSource(sources: MovieSource[], like: Pick<MovieSource, 'addon' | 'label'> | undefined) {
  const playable = sources.filter(s => s.kind === 'direct')
  const wanted = like ? resolution(like.label) : null
  return playable.find(s => like && s.addon === like.addon && resolution(s.label) === wanted)
    ?? playable.find(s => like && s.addon === like.addon)
    ?? playable[0]
}

/** "123 min", "2h 3min", "2 h" → seconds; null when it can't be read */
export function runtimeSeconds(runtime: string | null | undefined): number | null {
  if (!runtime) return null
  const hours = /(\d+)\s*h/i.exec(runtime)
  const minutes = /(\d+)\s*(min|m\b)/i.exec(runtime)
  const total = (hours ? Number(hours[1]) * 3600 : 0) + (minutes ? Number(minutes[1]) * 60 : 0)
  return total > 0 ? total : null
}

/** More than a fifth off the title's length: probably not this film */
export function wrongLength(expected: number | null, actual: number): boolean {
  return !!expected && Number.isFinite(actual) && actual > 0 && Math.abs(actual - expected) > expected * 0.2
}
