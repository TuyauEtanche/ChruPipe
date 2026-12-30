/**
 * Pauses that someone meant: the viewer's, another device's, or the app's own. Any other pause came from the
 * phone, as when it is locked during a video (#245).
 */
const meant = new WeakSet<HTMLMediaElement>()

export function keepPaused(element: HTMLMediaElement) {
  if (meant.has(element)) return
  meant.add(element)
  element.addEventListener('play', () => meant.delete(element), { once: true })
}

/** For an element about to be used again: what was meant last time says nothing about this time */
export const forgetPause = (element: HTMLMediaElement) => { meant.delete(element) }

export const wasPausedOnPurpose = (element: HTMLMediaElement) => meant.has(element)
