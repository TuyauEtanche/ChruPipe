/**
 * Starts a player for something that didn't come right after a tap (another device, a watch party). Browsers,
 * Safari on iPhone in particular, only allow sound right after one: refused, it plays muted (always allowed) and
 * asks for one tap, so the video still goes on instead of sitting paused. [blocked] when even that is refused.
 * No await before play(): inside a tap this is an ordinary start.
 */
import { startPlaying } from '../utils/leader'
import { useConnectStore } from './useConnectStore'

export function playOrMute(element: HTMLMediaElement, blocked: () => void = () => {}) {
  startPlaying(element).catch((error: unknown) => {
    if ((error as { name?: string })?.name !== 'NotAllowedError') return
    element.muted = true
    startPlaying(element)
      .then(() => useConnectStore.getState().setNeedsTapForSound(true))
      .catch(blocked)
  })
}
