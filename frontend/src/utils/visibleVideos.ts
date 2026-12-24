import type { VideoModel } from '../types'

export interface HiddenKinds {
  hideShorts: boolean
  hideMembersOnly: boolean
}

/** Whether the "Hide Shorts" and "Hide members-only videos" settings let a listed video through. */
export function isVisible(video: VideoModel, { hideShorts, hideMembersOnly }: HiddenKinds): boolean {
  return !(hideShorts && video.isShort) && !(hideMembersOnly && video.isMembersOnly === true)
}
