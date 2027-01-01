/**
 * A play, pause or seek that the viewer asked for, as opposed to the app's own or the phone's. A watch party
 * registers a handler to pass it on to everyone. Without one, each call does what it always did.
 */
import { startPlaying, stopPlaying } from './leader'

export interface ViewerHandler {
  play(media: HTMLMediaElement): void
  pause(media: HTMLMediaElement): void
  seek(media: HTMLMediaElement, seconds: number): void
}

let handler: ViewerHandler | null = null

export function onViewerIntent(next: ViewerHandler): () => void {
  handler = next
  return () => { if (handler === next) handler = null }
}

/** [otherwise] is how this caller plays when nobody handles it. No await before it: iPhone needs it inside the tap. */
export function viewerPlay(media: HTMLMediaElement, otherwise?: () => void) {
  if (handler) handler.play(media)
  else if (otherwise) otherwise()
  else void startPlaying(media).catch(() => {})
}

export function viewerPause(media: HTMLMediaElement) {
  if (handler) handler.pause(media)
  else stopPlaying(media, { meant: true })
}

export function viewerSeek(media: HTMLMediaElement, seconds: number) {
  if (handler) handler.seek(media, seconds)
  else media.currentTime = seconds
}
