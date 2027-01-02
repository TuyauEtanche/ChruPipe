import type { HistoryModel } from '../types'
import { rowVideo } from '../videoMenu/rowVideo'

/** The sides whose entries History hides while they are off */
export interface SidesOn { archive: boolean; movies: boolean }

const SIDE_NAMES = { archive: 'Archive', movies: 'Movies & TV' } as const
type HideableSide = keyof typeof SIDE_NAMES

/** Which side a row belongs to, told by its id, the same rule the server uses */
const sideOf = (item: Pick<HistoryModel, 'videoId'>): HideableSide | null => {
  const service = rowVideo(item as HistoryModel).service
  return service === 'archive' || service === 'movies' ? service : null
}

/** The entries History shows: a side's only while it is on */
export function visibleHistory<T extends Pick<HistoryModel, 'videoId'>>(items: T[] | undefined, on: SidesOn) {
  return items?.filter(item => { const side = sideOf(item); return !side || on[side] })
}

export const sidesOn = (sides: { id: string }[]): SidesOn => ({
  archive: sides.some(side => side.id === 'archive'),
  movies: sides.some(side => side.id === 'movies'),
})

export function hiddenHistoryWarning(hidden: HideableSide[]) {
  const names = hidden.map(side => SIDE_NAMES[side])
  return `This also clears your ${names.join(' and ')} history, which is hidden while ${names.join(' and ')} ${names.length > 1 ? 'are' : 'is'} off.`
}

/**
 * Whether to clear all history. "Clear" also removes what's hidden, so say so
 * when something is; otherwise ask `usual`, or nothing when there's none.
 */
export function confirmClear(
  items: Pick<HistoryModel, 'videoId'>[] | undefined,
  on: SidesOn,
  usual?: string,
  ask: (message: string) => boolean = message => window.confirm(message),
) {
  const hidden = (['archive', 'movies'] as const).filter(side => !on[side] && items?.some(item => sideOf(item) === side))
  const message = hidden.length ? hiddenHistoryWarning(hidden) : usual
  return !message || ask(message)
}
