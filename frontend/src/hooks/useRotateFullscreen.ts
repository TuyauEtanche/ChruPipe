import { useEffect, useRef, type RefObject } from 'react'
import { enterFullscreen, exitFullscreen, isPhone, rotationHandler, watchRotation } from '../utils/rotateFullscreen'

/**
 * Phones: turning sideways fills the screen with the video, turning back
 * restores the page. Lives on the page, not the controls, which are gone while
 * a video loads.
 */
export function useRotateFullscreen(
  videoRef: RefObject<HTMLVideoElement>,
  shellRef: RefObject<HTMLDivElement>,
  fullscreen: boolean,
  onFullscreenChange: (fullscreen: boolean) => void,
) {
  const fullscreenRef = useRef(fullscreen)
  fullscreenRef.current = fullscreen
  const handlerRef = useRef<ReturnType<typeof rotationHandler>>()
  useEffect(() => {
    if (!isPhone()) return
    const handler = rotationHandler({
      video: () => videoRef.current,
      shell: () => shellRef.current,
      fullscreen: () => fullscreenRef.current,
      doc: () => document,
      enter: shell => enterFullscreen(shell, onFullscreenChange),
      exit: () => exitFullscreen(onFullscreenChange),
    })
    handlerRef.current = handler
    return watchRotation(handler.rotate)
  }, [videoRef, shellRef, onFullscreenChange])
  // A turn made while loading: apply it as soon as the player appears
  useEffect(() => { handlerRef.current?.apply() })
}
