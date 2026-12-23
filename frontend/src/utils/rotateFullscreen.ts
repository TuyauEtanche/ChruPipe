/**
 * Turning a phone sideways makes the video fill the screen, and turning it back
 * restores the page (#35). Only actual rotations count, so leaving fullscreen by
 * hand in landscape is respected until the phone is turned again.
 */

/** A touch screen with a phone-sized short side; tablets browse in landscape */
export function isPhone(win: Window = window): boolean {
  return Boolean(win.matchMedia?.('(pointer: coarse)').matches) &&
    Math.min(win.screen.width, win.screen.height) < 600
}

/** The way the device is held. Not the CSS orientation, which an open keyboard flips */
function isLandscape(win: Window): boolean {
  const type = win.screen.orientation?.type
  if (type) return type.startsWith('landscape')
  return Math.abs(Number((win as { orientation?: number }).orientation ?? 0)) === 90 // iOS before 16.4
}

/** Calls [onRotate] when the device goes between portrait and landscape */
export function watchRotation(onRotate: (landscape: boolean) => void, win: Window = window): () => void {
  let last = isLandscape(win)
  const check = () => {
    const landscape = isLandscape(win)
    if (landscape === last) return // e.g. turned from one landscape side to the other
    last = landscape
    onRotate(landscape)
  }
  const orientation = win.screen.orientation
  const target: EventTarget = orientation?.type ? orientation : win
  const event = orientation?.type ? 'change' : 'orientationchange'
  target.addEventListener(event, check)
  return () => target.removeEventListener(event, check)
}
