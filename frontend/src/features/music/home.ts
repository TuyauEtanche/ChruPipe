/**
 * ChruPipe Music's Home: the chips, the quick tiles at the top and the
 * shelves under them. Pure helpers (tested); the page is ./Music.tsx.
 */
import type { MusicArtistPage, MusicCollection, MusicTrack } from '../../types'
import type { LibraryItem } from '../../components/library/libraryItems'

/**
 * The tiles at the top (two columns on phones): Liked songs, then what you
 * opened or added most recently. On this device has its own place in the
 * menu and Your Library, so it isn't one of them.
 */
export function quickTiles(sortedRecents: LibraryItem[], max = 8): LibraryItem[] {
  return sortedRecents.filter(i => i.kind !== 'device').slice(0, max)
}

/** Recently played songs, once each */
export function recentSongs(recent: MusicTrack[], max = 12): MusicTrack[] {
  const seen = new Set<string>()
  return recent.filter(t => !seen.has(t.id) && seen.add(t.id)).slice(0, max)
}

/** One radio per artist you played lately, started from one of their songs */
export function radioSeeds(recent: MusicTrack[], max = 8): MusicTrack[] {
  const seen = new Set<string>()
  const seeds: MusicTrack[] = []
  for (const t of recent) {
    const who = t.artist.trim().toLocaleLowerCase()
    if (!who || seen.has(who)) continue
    seen.add(who)
    seeds.push(t)
    if (seeds.length === max) break
  }
  return seeds
}

/** "Neon Coast radio" (artist names from YouTube often end in " - Topic") */
export function radioTitle(track: MusicTrack): string {
  return `${track.artist.replace(/\s+-\s+Topic$/i, '')} radio`
}

/**
 * Albums and singles from the artists you follow: a couple from each, taking
 * turns so one artist doesn't fill the shelf.
 */
export function fromYourArtists(pages: MusicArtistPage[], perArtist = 2, max = 12): MusicCollection[] {
  const lists = pages.map(p => p.albums.slice(0, perArtist))
  const out: MusicCollection[] = []
  const seen = new Set<string>()
  for (let round = 0; round < perArtist; round++) {
    for (const list of lists) {
      const album = list[round]
      if (!album || seen.has(album.url)) continue
      seen.add(album.url)
      out.push(album)
    }
  }
  return out.slice(0, max)
}

/** Whose new music to look up: the artists you followed most recently */
export function artistsToCheck<T extends { followedAt: number }>(followed: T[], max = 6): T[] {
  return [...followed].sort((a, b) => b.followedAt - a.followedAt).slice(0, max)
}

/** What Home shows: everything, or one kind. The choice is in the address (/music?show=…). */
export type HomeShow = 'all' | 'music' | 'podcasts'

export const HOME_CHIPS: { id: HomeShow; label: string; to: string }[] = [
  { id: 'all', label: 'All', to: '/music' },
  { id: 'music', label: 'Music', to: '/music?show=music' },
  { id: 'podcasts', label: 'Podcasts', to: '/music?show=podcasts' },
]

export function homeShow(search: string): HomeShow {
  const show = new URLSearchParams(search).get('show')
  return show === 'music' || show === 'podcasts' ? show : 'all'
}
