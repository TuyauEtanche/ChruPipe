/**
 * Pauses that someone meant: the viewer's, another device's, or the app's own. Any other pause came from the
 * phone, as when it is locked during a video (#245).
 */
const meant = new WeakSet<HTMLMediaElement>()

export function pauseOnPurpose(element: HTMLMediaElement) {
  keepPaused(element)
  element.pause()
}

/**
 * The same for an element that doesn't play. Without pause(): Safari keeps one play or pause state for the whole
 * page, and pause() sets it even on an element that is paused already, while another one plays (#279).
 */
export function keepPaused(element: HTMLMediaElement) {
  meant.add(element)
  element.addEventListener('play', () => meant.delete(element), { once: true })
}

/** For an element about to be used again: what was meant last time says nothing about this time */
export const forgetPause = (element: HTMLMediaElement) => { meant.delete(element) }

export const wasPausedOnPurpose = (element: HTMLMediaElement) => meant.has(element)
