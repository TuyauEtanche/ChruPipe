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

/** Real fullscreen where the browser has it, otherwise the player fills the window */
export function enterFullscreen(shell: HTMLElement, onChange: (fullscreen: boolean) => void, sideways = false) {
  delete shell.dataset.sideways
  // Marked on the element, which outlives the controls while the next video loads
  const fill = () => {
    shell.dataset.fill = 'true'
    if (sideways) shell.dataset.sideways = 'true' // styled in index.css
    onChange(true)
  }
  if (shell.requestFullscreen && document.fullscreenEnabled) {
    delete shell.dataset.fill
    shell.requestFullscreen().catch(fill)
  } else {
    fill() // iPhone
  }
}

export function exitFullscreen(onChange: (fullscreen: boolean) => void) {
  if (document.fullscreenElement) void document.exitFullscreen()
  else onChange(false) // leaving the iPhone-style fallback
}

export type RotationPlayer = {
  video: () => (HTMLVideoElement & { webkitPresentationMode?: string }) | null
  shell: () => HTMLElement | null
  fullscreen: () => boolean
  doc: () => { fullscreenElement: Element | null; pictureInPictureElement?: Element | null; activeElement: Element | null }
  enter: (shell: HTMLElement) => void
  exit: () => void
}

/**
 * What a turn does to the player. A turn to landscape with no video yet (still
 * loading) is kept, and applied by [apply] once the player is there.
 */
export function rotationHandler(player: RotationPlayer) {
  let pending = false
  const apply = () => {
    const video = player.video()
    const shell = player.shell()
    if (!pending || !video || !shell) return
    pending = false
    const doc = player.doc()
    // The video is floating (PiP) or in Apple's own player: leave it there
    if ((video.webkitPresentationMode ?? 'inline') !== 'inline' || doc.pictureInPictureElement) return
    const typing = ['INPUT', 'TEXTAREA'].includes(doc.activeElement?.tagName ?? '')
    if (!typing && !player.fullscreen() && !doc.fullscreenElement) player.enter(shell)
  }
  const rotate = (landscape: boolean) => {
    // The screen turns after all (no rotation lock): the player no longer needs to
    if (landscape) delete player.shell()?.dataset.sideways
    pending = landscape
    if (landscape) apply()
    else if (player.fullscreen() || player.doc().fullscreenElement) player.exit()
  }
  return { rotate, apply }
}

/**
 * The fullscreen button on a phone held upright turns a wide video sideways
 * (#220), for watching with the rotation lock on. A page can't tell whether the
 * lock is on, so it always does, and always the same way.
 */
export function wantsSideways(video: HTMLVideoElement | null, win: Window = window): boolean {
  const upright = Boolean(win.matchMedia?.('(orientation: portrait)').matches)
  return isPhone(win) && upright && !(video && video.videoHeight > video.videoWidth)
}

/** Whether the player is turned right now. The mark outlives fullscreen, so ask both */
export function isTurned(shell: HTMLElement | null, fullscreen: boolean, win: Window = window): boolean {
  return fullscreen && Boolean(shell?.dataset.sideways) && Boolean(win.matchMedia?.('(orientation: portrait)').matches)
}

/** How far across the player a touch is, 0 to 1. Turned, "across" runs down the screen */
export function fractionAcross(point: { clientX: number; clientY: number }, rect: DOMRect, turned: boolean): number {
  return turned ? (point.clientY - rect.top) / rect.height : (point.clientX - rect.left) / rect.width
}
