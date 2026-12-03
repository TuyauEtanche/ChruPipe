/**
 * Short counts the way YouTube shows them: three significant digits, cut
 * (not rounded) so a number never looks bigger than it is.
 *   759_123 → "759K", 75_912 → "75.9K", 7_050_000 → "7.05M", 999 → "999"
 */
const UNITS: [number, string][] = [[1e9, 'B'], [1e6, 'M'], [1e3, 'K']]

export function formatCount(n: number): string {
  if (!Number.isFinite(n) || n < 0) return ''
  const whole = Math.floor(n)
  for (const [size, unit] of UNITS) {
    if (whole < size) continue
    const value = whole / size
    const decimals = value >= 100 ? 0 : value >= 10 ? 1 : 2
    const factor = 10 ** decimals
    // A tiny nudge so 7.05 (stored as 7.0499999…) isn't cut to 7.04
    const cut = Math.floor(value * factor + 1e-9) / factor
    return `${cut.toFixed(decimals).replace(/\.?0+$/, '')}${unit}`
  }
  return String(whole)
}

/** "759K subscribers", "1 subscriber"; empty when the count is unknown (negative) */
export function formatSubscribers(n: number | undefined | null): string {
  if (n == null || n < 0) return ''
  return `${formatCount(n)} subscriber${n === 1 ? '' : 's'}`
}
