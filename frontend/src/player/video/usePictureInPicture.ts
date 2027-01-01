import { useCallback, useEffect, useState, type RefObject } from 'react'

type PiPVideo = HTMLVideoElement & {
  webkitSupportsPresentationMode?: (mode: string) => boolean
  webkitSetPresentationMode?: (mode: string) => void
  webkitPresentationMode?: string
}

/**
 * Whether this video can float. Apple's own answer wins where it exists: in an
 * iPhone Home Screen app `document.pictureInPictureEnabled` says true and the
 * request is then refused (WebKit bug 303885). The buttons come back by
 * themselves once that answer turns true. It is only meaningful once the video
 * has its metadata.
 */
export function canPictureInPicture(video: PiPVideo | null): boolean {
  if (!video) return false
  if (video.webkitSupportsPresentationMode) {
    return video.readyState > 0 && video.webkitSupportsPresentationMode('picture-in-picture')
  }
  return Boolean(video.ownerDocument.pictureInPictureEnabled)
}

export const isFloating = (video: PiPVideo) =>
  video.webkitPresentationMode === 'picture-in-picture' || video.ownerDocument.pictureInPictureElement === video

export async function togglePictureInPicture(video: PiPVideo | null): Promise<void> {
  if (!video) return
  try {
    if (video.ownerDocument.pictureInPictureElement) await video.ownerDocument.exitPictureInPicture()
    else if (video.webkitPresentationMode === 'picture-in-picture') video.webkitSetPresentationMode?.('inline')
    else if (video.requestPictureInPicture) await video.requestPictureInPicture()
    else video.webkitSetPresentationMode?.('picture-in-picture')
  } catch (err) {
    console.warn('[PiP] Not supported or denied:', err)
  }
}

const EVENTS = [
  'loadedmetadata', 'loadeddata', 'playing', 'resize', 'emptied',
  'enterpictureinpicture', 'leavepictureinpicture', 'webkitpresentationmodechanged',
]

/** The state behind a picture in picture button; [videoKey] changes with the <video> element */
export function usePictureInPicture(videoRef: RefObject<HTMLVideoElement>, videoKey: string) {
  const [state, setState] = useState({ supported: false, active: false })

  useEffect(() => {
    const video = videoRef.current as PiPVideo | null
    const sync = () => setState({
      supported: canPictureInPicture(video),
      active: Boolean(video && isFloating(video)),
    })
    sync()
    EVENTS.forEach(e => video?.addEventListener(e, sync))
    return () => EVENTS.forEach(e => video?.removeEventListener(e, sync))
  }, [videoRef, videoKey])

  const toggle = useCallback(() => togglePictureInPicture(videoRef.current), [videoRef])
  return { ...state, toggle }
}
