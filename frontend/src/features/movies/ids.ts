/**
 * Ids of Movies & TV entries in History and My list: `movies:movie:<id>` and
 * `movies:series:<show id>:<season>:<episode>`. A show's own id may hold colons, so season and
 * episode are read from the end.
 */
export const MOVIES_PREFIX = 'movies:'

export const isMoviesId = (id: string) => id.startsWith(MOVIES_PREFIX)

export type MoviesRef =
  | { type: 'movie'; id: string }
  | { type: 'series'; id: string; season?: number; episode?: number }

export const movieKey = (id: string) => `${MOVIES_PREFIX}movie:${id}`

export const episodeKey = (showId: string, season: number, episode: number) =>
  `${MOVIES_PREFIX}series:${showId}:${season}:${episode}`

/** A show as a whole, as My list keeps it */
export const showKey = (showId: string) => `${MOVIES_PREFIX}series:${showId}`

export function parseMoviesId(key: string): MoviesRef | null {
  const movie = /^movies:movie:(.+)$/.exec(key)
  if (movie) return { type: 'movie', id: movie[1] }
  const episode = /^movies:series:(.+):(\d+):(\d+)$/.exec(key)
  if (episode) return { type: 'series', id: episode[1], season: Number(episode[2]), episode: Number(episode[3]) }
  const show = /^movies:series:(.+)$/.exec(key)
  return show ? { type: 'series', id: show[1] } : null
}

/** The title's page; an episode's entry opens its show at that episode */
export function titlePath(type: string, id: string, at?: { season?: number; episode?: number }): string {
  const base = `/movies/title/${encodeURIComponent(type)}/${encodeURIComponent(id)}`
  return at?.season !== undefined && at.episode !== undefined ? `${base}?s=${at.season}&e=${at.episode}` : base
}

/** Where a History or My list entry leads */
export function moviesPathOf(key: string): string {
  const ref = parseMoviesId(key)
  if (!ref) return '/movies'
  return titlePath(ref.type, ref.id, ref.type === 'series' ? ref : undefined)
}
