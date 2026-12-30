/** "Tap for sound" over the player when a video handed over from another device had to start muted */
import { startPlaying, tookOver, viewerOwnsMute } from '../utils/leader'
import { Volume2 } from 'lucide-react'
import type { RefObject } from 'react'
import { useConnectStore } from './useConnectStore'

export default function TapForSound({ videoRef }: { videoRef: RefObject<HTMLVideoElement> }) {
  const needed = useConnectStore(s => s.needsTapForSound)
  if (!needed) return null
  return (
    <button
      onClick={e => {
        e.stopPropagation()
        const video = videoRef.current
        if (video) {
          viewerOwnsMute(video)
          video.muted = false
          if (video.volume === 0) video.volume = 1
          if (video.paused) startPlaying(video).catch(() => {})
          else tookOver(video)
        }
        useConnectStore.getState().setNeedsTapForSound(false)
      }}
      className="absolute top-3 left-3 z-20 flex items-center gap-2 rounded-full bg-white px-4 py-2 text-sm font-semibold text-black shadow-lg"
    >
      <Volume2 size={18} /> Tap for sound
    </button>
  )
}
