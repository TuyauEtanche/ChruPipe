/** Share of a video you need to have seen for it to count as watched */
export const WATCHED_THRESHOLD = 0.8

/**
 * Whether a History entry counts as watched: 80% or more seen, or marked
 * with the eye button (saved as fully watched). Partly watched videos stay
 * on Home. With no known length, any History entry counts. Same rule as the
 * backend's util/Watched.kt.
 */
export function isWatched(
  entry: { watchedSeconds: number; duration: number } | undefined,
  videoDuration = 0,
): boolean {
  if (!entry) return false
  const length = entry.duration > 0 ? entry.duration : videoDuration
  return length <= 0 || entry.watchedSeconds >= length * WATCHED_THRESHOLD
}
