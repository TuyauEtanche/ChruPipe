/** The settings categories, in order, and where an address under /settings leads */
import { Clapperboard, Info, Lock, MonitorSpeaker, Music, Palette, PlayCircle, SkipForward, User, Filter, type LucideIcon } from 'lucide-react'

export type CategoryId =
  | 'account' | 'appearance' | 'playback' | 'music' | 'content'
  | 'movies' | 'sponsorblock' | 'remote' | 'privacy' | 'about'

export interface Category {
  id: CategoryId
  name: string
  icon: LucideIcon
  /** Where the choices on this page are saved */
  note?: string
}

const DEVICE = 'Saved on this device.'

export const CATEGORIES: Category[] = [
  { id: 'account', name: 'Account', icon: User, note: 'Follows your profile.' },
  { id: 'appearance', name: 'Appearance', icon: Palette, note: DEVICE },
  { id: 'playback', name: 'Video playback', icon: PlayCircle, note: DEVICE },
  { id: 'music', name: 'Music & podcasts', icon: Music, note: DEVICE },
  { id: 'content', name: 'Content', icon: Filter, note: 'Which sides show at the top, hidden channels and hidden videos follow your profile; hiding Shorts and members-only videos is saved on this device.' },
  { id: 'movies', name: 'Movies & TV', icon: Clapperboard, note: 'Add-ons.' },
  { id: 'sponsorblock', name: 'SponsorBlock', icon: SkipForward, note: DEVICE },
  { id: 'remote', name: 'Remote playback', icon: MonitorSpeaker, note: DEVICE },
  { id: 'privacy', name: 'Privacy & data', icon: Lock, note: 'History and backups follow your profile; recent searches stay on this device.' },
  { id: 'about', name: 'About', icon: Info },
]

/** The categories this profile has: Movies & TV needs the side, except for the admin, who looks after everyone's add-ons */
export const categoriesFor = (moviesOn: boolean, isAdmin: boolean) =>
  CATEGORIES.filter(c => c.id !== 'movies' || moviesOn || isAdmin)

export const categoryPath = (id: CategoryId) => `/settings/${id}`

/** Links to a part of the old single page, by their #anchor */
const LEGACY_HASHES: Record<string, CategoryId> = { '#hidden-channels': 'content', '#account': 'account' }

/**
 * Where to go instead, or null to show the page asked for.
 * `slug` is what follows /settings/ ('' for /settings itself); `wide` is the
 * two-pane layout, which always has a category selected.
 */
export function settingsRedirect(slug: string, hash: string, wide: boolean, isAdmin: boolean): string | null {
  // Server settings moved to the admin area
  if (slug === 'server') return isAdmin ? '/admin/server' : '/settings'
  if (!slug) {
    const legacy = LEGACY_HASHES[hash]
    if (legacy) return categoryPath(legacy) + hash
    return wide ? categoryPath('account') : null
  }
  return CATEGORIES.some(c => c.id === slug) ? null : '/settings'
}
