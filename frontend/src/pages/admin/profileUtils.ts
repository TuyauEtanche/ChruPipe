/** "5" or "2.5" (GB) → MB; blank → null (no limit); invalid → null */
export function gbToMb(value: string): number | null {
  const gb = Number(value.trim().replace(',', '.'))
  if (!value.trim() || !Number.isFinite(gb) || gb <= 0) return null
  return Math.round(gb * 1024)
}

/** MB → the GB number shown in the limit field; no limit → '' */
export const mbToGb = (mb: number | null) => (mb ? String(+(mb / 1024).toFixed(2)) : '')

/** Removing a profile needs its name typed exactly */
export const removalConfirmed = (typed: string, username: string) => typed === username
