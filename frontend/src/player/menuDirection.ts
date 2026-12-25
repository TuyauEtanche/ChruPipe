/** Room a track's ⋮ menu needs (px) */
export const MENU_HEIGHT = 370

interface Box { top: number; bottom: number }

/** Upwards only when the menu would not fit below the row but does fit above it, within what can be seen */
export function menuOpensUp(row: Box, visible: Box): boolean {
  return row.bottom > visible.bottom - MENU_HEIGHT && row.top - visible.top > MENU_HEIGHT
}

/** The part of the screen `el` can be seen in: its nearest scrolling parent, clipped to the window */
export function visibleBox(el: HTMLElement): Box {
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const overflow = getComputedStyle(p).overflowY
    if (overflow !== 'auto' && overflow !== 'scroll') continue
    const r = p.getBoundingClientRect()
    return { top: Math.max(0, r.top), bottom: Math.min(window.innerHeight, r.bottom) }
  }
  return { top: 0, bottom: window.innerHeight }
}
