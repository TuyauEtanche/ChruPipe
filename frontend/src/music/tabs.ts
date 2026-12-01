/**
 * ChruPipe Music on phones: the tab bar at the bottom (Home, Search, Your
 * Library, Create). Which tab lights up for each page.
 */

export type MusicTab = 'home' | 'search' | 'library'

export const MUSIC_TAB_PATHS: Record<MusicTab, string> = {
  home: '/music',
  search: '/music/search',
  library: '/music/library',
}

/** The tab a page belongs to, or null for pages opened from anywhere (artist, album) */
export function musicTabFor(pathname: string): MusicTab | null {
  const path = pathname.replace(/\/+$/, '') || '/'
  if (path === '/music') return 'home'
  if (path === '/music/search') return 'search'
  if (path === '/music/library' || path === '/music/liked' || path === '/offline' || path.startsWith('/music/playlist/')) {
    return 'library'
  }
  return null
}

/** Older links searched on the Music home (/music?q=…): they now open the Search tab */
export function legacySearchPath(search: string): string | null {
  const params = new URLSearchParams(search)
  return params.get('q')?.trim() ? `/music/search?${params.toString()}` : null
}
