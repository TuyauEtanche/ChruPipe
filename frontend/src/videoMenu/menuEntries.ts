/** Which entries a video's ⋮ menu has, in order, with their current wording. Entries that don't apply are left out. */
import type { VideoModel } from '../types'
import type { OfflineItem } from '../offline/types'
import { isActive } from '../offline/types'

export type MenuEntryId = 'playNext' | 'queue' | 'watchLater' | 'playlist' | 'download' | 'share' | 'watched' | 'hide' | 'unhide' | 'hideChannel'

export interface MenuEntry { id: MenuEntryId; label: string }

export interface MenuState {
  canDownload: boolean
  queued: boolean
  inWatchLater: boolean
  watched: boolean
  /** The video's copy on this device, if any */
  saved?: OfflineItem
  /** "Downloading 40%" and the like, for a copy on its way */
  activeLabel?: string
  canHideChannel: boolean
  /** Hidden from suggestions already */
  hidden?: boolean
  /** The card is on a suggestion screen (Home, Subscriptions, Popular, Related) */
  suggestion?: boolean
  noHide?: boolean
}

export function menuEntries(video: VideoModel, state: MenuState): MenuEntry[] {
  const entries: MenuEntry[] = []
  const archive = video.service === 'archive'
  const queueable = !archive && video.duration >= 0
  const live = !!video.isLive || video.duration < 0

  if (queueable && !state.queued) entries.push({ id: 'playNext', label: 'Play next' })
  if (queueable) entries.push({ id: 'queue', label: state.queued ? 'Remove from queue' : 'Add to queue' })
  if (!archive) entries.push({ id: 'watchLater', label: state.inWatchLater ? 'Remove from Watch later' : 'Watch later' })
  if (!archive) entries.push({ id: 'playlist', label: 'Add to playlist' })
  if (state.canDownload && video.service === 'youtube' && !live) {
    const { saved } = state
    const label = !saved ? 'Download to this device'
      : saved.status === 'done' ? 'On this device'
        : isActive(saved.status) ? state.activeLabel ?? 'Waiting…'
          : 'Try downloading again'
    entries.push({ id: 'download', label })
  }
  if (!archive) entries.push({ id: 'share', label: 'Share' })
  entries.push({ id: 'watched', label: state.watched ? 'Mark as unwatched' : 'Mark as watched' })
  if (!archive && !state.noHide) {
    if (state.suggestion) { if (!state.hidden) entries.push({ id: 'hide', label: 'Hide this video' }) }
    else if (state.hidden) entries.push({ id: 'unhide', label: 'Show in suggestions again' })
    else entries.push({ id: 'hide', label: 'Hide from suggestions' })
  }
  if (state.canHideChannel && video.uploaderUrl) entries.push({ id: 'hideChannel', label: "Don't show this channel" })
  return entries
}
