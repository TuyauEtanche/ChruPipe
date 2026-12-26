/** Lock screen title, picture, buttons and time for the watch page's video, Audio only included (#258) */
import { useEffect, useRef, type RefObject } from 'react'
import { holdLockScreen, releaseLockScreen, showVideoPosition, type VideoInfo } from '../../../player/lockScreen'
import type { StreamModel } from '../../../types'

const MOVES = ['loadedmetadata', 'durationchange', 'playing', 'pause', 'seeked', 'ratechange'] as const

interface Options {
  videoRef: RefObject<HTMLVideoElement>
  /** Changes with whatever the <video> plays */
  videoElementKey: string
  stream: StreamModel | undefined
  /** Another device plays the video, not this page */
  elsewhere: boolean
}

export function useVideoLockScreen({ videoRef, videoElementKey, stream, elsewhere }: Options) {
  const heldRef = useRef<HTMLVideoElement | null>(null)

  useEffect(() => {
    if (elsewhere) { releaseLockScreen(heldRef.current); return }
    const video = videoRef.current
    if (!video || !stream) return
    const info: VideoInfo = {
      title: stream.title, artist: stream.uploader, artworkUrl: stream.thumbnailUrl,
      duration: stream.duration, live: stream.isLive ?? false,
    }
    heldRef.current = video
    const hold = () => holdLockScreen(video, info)
    const move = () => showVideoPosition(video, info)
    if (!video.paused) hold()
    video.addEventListener('play', hold)
    MOVES.forEach(name => video.addEventListener(name, move))
    return () => {
      video.removeEventListener('play', hold)
      MOVES.forEach(name => video.removeEventListener(name, move))
    }
  }, [videoRef, videoElementKey, stream, elsewhere])

  // Only when the page closes: between two videos the lock screen stays with this player
  useEffect(() => () => releaseLockScreen(heldRef.current), [])
}
