/**
 * The episode's video inside Now Playing (and the computer full-screen view).
 * Muted: the sound is the Music player's, which keeps going with the screen
 * locked. The picture follows the audio (episodeVideo.ts) and catches up when
 * the page is seen again after an iPhone paused it.
 */
import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Loader2, X } from 'lucide-react'
import { extractorApi, apiErrorMessage } from '../../api/client'
import { proxyMediaUrl } from '../../utils/playback'
import { audioTime } from '../../music/player'
import { useMusicStore } from '../../music/useMusicStore'
import { SYNC_EVERY_MS, pickEpisodeVideo, syncPlan } from './episodeVideo'

export default function EpisodeVideo({ videoId, className }: { videoId: string; className?: string }) {
  const found = useQuery({
    queryKey: ['episode-video', videoId],
    // The same lookup the audio used, so it is usually already cached on the server
    queryFn: async () => pickEpisodeVideo(await extractorApi.getStreamById(videoId, true)),
    staleTime: 20 * 60_000, // stream links expire
    retry: 1,
  })
  const close = () => useMusicStore.setState({ episodeVideo: false })

  if (found.isLoading) {
    return <Frame className={className}><Loader2 size={28} className="animate-spin text-neutral-400" /></Frame>
  }
  if (found.isError || !found.data) {
    return (
      <Frame className={className}>
        <div className="p-4 text-center text-sm text-neutral-300">
          <p>{found.isError ? apiErrorMessage(found.error, "Couldn't load the video.") : 'No video for this episode.'}</p>
          <button type="button" onClick={close} className="mt-3 rounded-full bg-neutral-700 px-4 py-1.5 text-sm hover:bg-neutral-600">Back to the cover</button>
        </div>
      </Frame>
    )
  }
  return <Picture key={found.data.url} src={proxyMediaUrl(found.data.url)} className={className} onClose={close} onBroken={() => { void found.refetch() }} />
}

function Frame({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div data-testid="episode-video" className={`flex aspect-video w-full items-center justify-center rounded-xl bg-neutral-900 shadow-2xl ${className ?? ''}`}>
      {children}
    </div>
  )
}

function Picture({ src, className, onClose, onBroken }: { src: string; className?: string; onClose: () => void; onBroken: () => void }) {
  const ref = useRef<HTMLVideoElement>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const video = ref.current
    if (!video) return
    const tick = () => {
      const s = useMusicStore.getState()
      const plan = syncPlan({
        audioTime: audioTime(),
        audioPlaying: s.playing && !s.loading,
        audioRate: s.rate,
        videoTime: video.currentTime,
        videoPaused: video.paused,
        videoRate: video.playbackRate,
        visible: !document.hidden,
        duration: s.duration,
      })
      if (plan.rate !== undefined) video.playbackRate = plan.rate
      if (plan.seekTo !== undefined) video.currentTime = plan.seekTo
      if (plan.play) video.play().catch(() => { /* not allowed right now: tried again next tick */ })
      if (plan.pause) video.pause()
    }
    tick()
    const timer = setInterval(tick, SYNC_EVERY_MS)
    // Coming back to the page (unlocking an iPhone): catch up at once
    document.addEventListener('visibilitychange', tick)
    window.addEventListener('pageshow', tick)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', tick)
      window.removeEventListener('pageshow', tick)
    }
  }, [src])

  if (failed) {
    return (
      <Frame className={className}>
        <div className="p-4 text-center text-sm text-neutral-300">
          <p>The video stopped loading. The audio keeps playing.</p>
          <div className="mt-3 flex justify-center gap-2">
            <button type="button" onClick={() => { setFailed(false); onBroken() }} className="rounded-full bg-neutral-700 px-4 py-1.5 hover:bg-neutral-600">Try again</button>
            <button type="button" onClick={onClose} className="rounded-full bg-neutral-800 px-4 py-1.5 hover:bg-neutral-700">Cover</button>
          </div>
        </div>
      </Frame>
    )
  }
  return (
    <div data-testid="episode-video" className={`relative aspect-video w-full overflow-hidden rounded-xl bg-black shadow-2xl ${className ?? ''}`}>
      <video
        ref={ref}
        src={src}
        muted
        // The player's own picture, not a video that takes over from it (player.ts)
        data-episode-picture
        playsInline
        preload="auto"
        disablePictureInPicture
        // The sound belongs to the Music player: keep this picture out of AirPlay and the lock screen
        x-webkit-airplay="deny"
        className="h-full w-full object-contain"
        onError={() => setFailed(true)}
      />
      <button type="button" onClick={onClose} aria-label="Show the cover instead" title="Back to the cover"
        className="absolute right-2 top-2 rounded-full bg-black/60 p-1.5 text-white hover:bg-black/80">
        <X size={16} />
      </button>
    </div>
  )
}
