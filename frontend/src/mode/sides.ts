/**
 * The sides of the app, in the order the top switch shows them. Videos and
 * Music are always there; an optional side is one a profile turns on in
 * Settings > Content. The server keeps its own list of the optional ids.
 */
import { Archive, MonitorPlay, Music, type LucideIcon } from 'lucide-react'
import type { UserModel } from '../types'
import type { AppMode } from './appMode'

export interface Side {
  id: AppMode
  /** Short name, in the switch and in Settings */
  label: string
  /** Full name, in titles */
  name: string
  icon: LucideIcon
  /** Where the side starts */
  home: string
  /** Pages under this path belong to the side; '/' takes every page no other side claims */
  basePath: string
  optional: boolean
  /** What an optional side is, shown beside its switch */
  description?: string
}

export const SIDES: Side[] = [
  { id: 'videos', label: 'Videos', name: 'StaveCast', icon: MonitorPlay, home: '/', basePath: '/', optional: false },
  { id: 'music', label: 'Music', name: 'StaveCast Music', icon: Music, home: '/music', basePath: '/music', optional: false },
  {
    id: 'archive', label: 'Archive', name: 'StaveCast Archive', icon: Archive, home: '/archive', basePath: '/archive',
    optional: true, description: 'Recordings of past streams, kept by streamer archives',
  },
]

/** The sides this profile sees. The profile remembered for offline mode may predate the field. */
export function enabledSides(user: Pick<UserModel, 'enabledSides'>): Side[] {
  const on = user.enabledSides ?? []
  return SIDES.filter(side => !side.optional || on.includes(side.id))
}
