import type { HistoryModel } from '../types'
import { rowVideo } from '../videoMenu/rowVideo'

export const HIDDEN_HISTORY_WARNING = 'This also clears your Archive history, which is hidden while Archive is off.'

/** The server calls every history row "youtube": only the id tells an Archive one ("<source>:<key>") */
const fromArchive = (item: Pick<HistoryModel, 'videoId'>) => rowVideo(item as HistoryModel).service === 'archive'

/** The entries History shows: Archive ones only while the side is on */
export function visibleHistory<T extends Pick<HistoryModel, 'videoId'>>(items: T[] | undefined, archiveOn: boolean) {
  return archiveOn ? items : items?.filter(item => !fromArchive(item))
}

/**
 * Whether to clear all history. "Clear" also removes what's hidden, so say so
 * when something is; otherwise ask `usual`, or nothing when there's none.
 */
export function confirmClear(
  items: Pick<HistoryModel, 'videoId'>[] | undefined,
  archiveOn: boolean,
  usual?: string,
  ask: (message: string) => boolean = message => window.confirm(message),
) {
  const hidden = (items?.length ?? 0) - (visibleHistory(items, archiveOn)?.length ?? 0)
  const message = hidden > 0 ? HIDDEN_HISTORY_WARNING : usual
  return !message || ask(message)
}
