/** The settings categories, in order, and where an address under /settings leads */
import { Info, Lock, MonitorSpeaker, Music, Palette, PlayCircle, Server, SkipForward, User, Filter, type LucideIcon } from 'lucide-react'

export type CategoryId =
  | 'account' | 'appearance' | 'playback' | 'music' | 'content'
  | 'sponsorblock' | 'remote' | 'privacy' | 'about' | 'server'

export interface Category {
  id: CategoryId
  name: string
  icon: LucideIcon
  /** Where the choices on this page are saved */
  note?: string
  adminOnly?: boolean
}

const DEVICE = 'Saved on this device.'

export const CATEGORIES: Category[] = [
  { id: 'account', name: 'Account', icon: User, note: 'Follows your profile.' },
  { id: 'appearance', name: 'Appearance', icon: Palette, note: DEVICE },
  { id: 'playback', name: 'Video playback', icon: PlayCircle, note: DEVICE },
  { id: 'music', name: 'Music & podcasts', icon: Music, note: DEVICE },
  { id: 'content', name: 'Content', icon: Filter, note: 'Hiding Shorts and members-only videos is saved on this device; hidden channels and videos follow your profile.' },
  { id: 'sponsorblock', name: 'SponsorBlock', icon: SkipForward, note: DEVICE },
  { id: 'remote', name: 'Remote playback', icon: MonitorSpeaker, note: DEVICE },
  { id: 'privacy', name: 'Privacy & data', icon: Lock, note: 'History and backups follow your profile; recent searches stay on this device.' },
  { id: 'about', name: 'About', icon: Info },
  // Temporary: moves to /admin in step 3 of #92
  { id: 'server', name: 'Server', icon: Server, note: 'Applies to everyone using this server.', adminOnly: true },
]

export const visibleCategories = (isAdmin: boolean) => CATEGORIES.filter(c => isAdmin || !c.adminOnly)

export const categoryPath = (id: CategoryId) => `/settings/${id}`

/** Links to a part of the old single page, by their #anchor */
const LEGACY_HASHES: Record<string, CategoryId> = { '#hidden-channels': 'content', '#account': 'account' }

/**
 * Where to go instead, or null to show the page asked for.
 * `slug` is what follows /settings/ ('' for /settings itself); `wide` is the
 * two-pane layout, which always has a category selected.
 */
export function settingsRedirect(slug: string, hash: string, wide: boolean, isAdmin: boolean): string | null {
  if (!slug) {
    const legacy = LEGACY_HASHES[hash]
    if (legacy) return categoryPath(legacy) + hash
    return wide ? categoryPath('account') : null
  }
  return visibleCategories(isAdmin).some(c => c.id === slug) ? null : '/settings'
}
