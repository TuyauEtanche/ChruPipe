import type { HistoryModel } from '../types'

export const HIDDEN_HISTORY_WARNING = 'This also clears your Archive history, which is hidden while Archive is off.'

/** The entries History shows: Archive ones only while the side is on */
export function visibleHistory<T extends Pick<HistoryModel, 'service'>>(items: T[] | undefined, archiveOn: boolean) {
  return archiveOn ? items : items?.filter(item => item.service !== 'archive')
}

/**
 * Whether to clear all history. "Clear" also removes what's hidden, so say so
 * when something is; otherwise ask `usual`, or nothing when there's none.
 */
export function confirmClear(
  items: Pick<HistoryModel, 'service'>[] | undefined,
  archiveOn: boolean,
  usual?: string,
  ask: (message: string) => boolean = message => window.confirm(message),
) {
  const hidden = (items?.length ?? 0) - (visibleHistory(items, archiveOn)?.length ?? 0)
  const message = hidden > 0 ? HIDDEN_HISTORY_WARNING : usual
  return !message || ask(message)
}
