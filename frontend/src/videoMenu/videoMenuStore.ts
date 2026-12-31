/** Which video's ⋮ menu is open (one at a time). VideoMenu, mounted once in App, shows it. */
import { create } from 'zustand'
import type { VideoModel } from '../types'

export interface MenuTarget {
  video: VideoModel
  /** Set on Popular: "Don't show this channel" */
  onHideChannel?: (video: VideoModel) => void
  /** The card is on a screen that suggests videos, where a hidden one disappears */
  suggestion?: boolean
  /** A row of the user's own lists: nothing to hide there */
  noHide?: boolean
  /** The ⋮ that opened the menu; focus goes back to it */
  opener?: HTMLElement | null
}

export const useVideoMenu = create<{ target: MenuTarget | null; seq: number }>(() => ({ target: null, seq: 0 }))

export function openVideoMenu(video: VideoModel, options: Omit<MenuTarget, 'video'> = {}) {
  useVideoMenu.setState(s => ({ target: { video, ...options }, seq: s.seq + 1 }))
}

export function closeVideoMenu() {
  useVideoMenu.setState({ target: null })
}
