/**
 * Where a film or episode was left, kept on this device only: for a profile that keeps no
 * Movies & TV history on the server.
 */
const KEY = (profile: number) => `movies-resume:${profile}`
const MOST = 50

type Places = Record<string, number>

const read = (profile: number): Places => {
  try { return JSON.parse(localStorage.getItem(KEY(profile)) ?? '{}') as Places } catch { return {} }
}

export function savedPlace(profile: number, key: string): number | null {
  const at = read(profile)[key]
  return typeof at === 'number' && at > 10 ? at : null
}

/** [length] 0 when unknown. Watched to the end (or barely started) is forgotten. */
export function savePlace(profile: number, key: string, seconds: number, length: number) {
  const places = read(profile)
  delete places[key]
  if (seconds > 10 && !(length > 0 && seconds >= length - 15)) places[key] = Math.floor(seconds)
  const kept = Object.fromEntries(Object.entries(places).slice(-MOST))
  try { localStorage.setItem(KEY(profile), JSON.stringify(kept)) } catch { /* full or blocked */ }
}

export function forgetPlaces(profile: number) {
  try { localStorage.removeItem(KEY(profile)) } catch { /* blocked */ }
}
