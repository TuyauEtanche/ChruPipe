/** Lock screen title, picture, buttons and time for the watch page's video, Audio only included (#258) */
import { useEffect, useRef, type RefObject } from 'react'
import { holdLockScreen, releaseLockScreen, showVideoPosition, type VideoInfo } from '../../../player/lockScreen'
import type { StreamModel } from '../../../types'

const MOVES = ['loadedmetadata', 'durationchange', 'playing', 'pause', 'seeked', 'ratechange'] as const

interface Options {
  /** The <video>, or the sound that takes over from it when the phone is locked */
  leaderRef: RefObject<HTMLMediaElement>
  /** Changes with whatever the leader plays, and with the leader */
  leaderKey: string
  soundLeads: boolean
  stream: StreamModel | undefined
  /** Another device plays the video, not this page */
  elsewhere: boolean
}

export function useVideoLockScreen({ leaderRef, leaderKey, soundLeads, stream, elsewhere }: Options) {
  const heldRef = useRef<HTMLMediaElement | null>(null)
  const ledBySoundRef = useRef(soundLeads)

  useEffect(() => {
    if (elsewhere) { releaseLockScreen(heldRef.current); return }
    const video = leaderRef.current
    if (!video || !stream) return
    const leaderChanged = ledBySoundRef.current !== soundLeads
    ledBySoundRef.current = soundLeads
    const info: VideoInfo = {
      title: stream.title, artist: stream.uploader, artworkUrl: stream.thumbnailUrl,
      duration: stream.duration, live: stream.isLive ?? false,
    }
    heldRef.current = video
    const hold = () => holdLockScreen(video, info)
    const move = () => showVideoPosition(video, info)
    // A new leader takes over even when paused: otherwise the old one keeps the lock screen for good
    if (!video.paused || leaderChanged) hold()
    video.addEventListener('play', hold)
    MOVES.forEach(name => video.addEventListener(name, move))
    return () => {
      video.removeEventListener('play', hold)
      MOVES.forEach(name => video.removeEventListener(name, move))
    }
  }, [leaderRef, leaderKey, soundLeads, stream, elsewhere])

  // Only when the page closes: between two videos the lock screen stays with this player
  useEffect(() => () => releaseLockScreen(heldRef.current), [])
}
