/**
 * useSubtitles: the watch page's subtitle track. Picks it from the languages in Settings and shows it on the <video>.
 */
import { useEffect, useRef, useState, type RefObject } from 'react'
import { useAppStore } from '../../../store/useAppStore'
import { pickSubtitle } from '../../../utils/playback'
import type { StreamModel, SubtitleTrack } from '../../../types'

interface Options {
  videoRef: RefObject<HTMLVideoElement>
  stream: StreamModel | undefined
  /** Changes when the <video> element is replaced */
  videoElementKey: string
}

export function useSubtitles({ videoRef, stream, videoElementKey }: Options) {
  const { subtitlesEnabled, subtitleLanguages } = useAppStore()
  const trackRef = useRef<HTMLTrackElement>(null)
  const [selectedSubtitle, setSelectedSubtitle] = useState<SubtitleTrack | null>(null)

  // Subtitles: pick from the preferred languages in Settings. Kept separate
  // from stream selection so turning CC on/off doesn't reload the video.
  useEffect(() => {
    if (!stream) return
    setSelectedSubtitle(subtitlesEnabled ? pickSubtitle(stream.subtitles, subtitleLanguages) : null)
  }, [stream?.id, subtitlesEnabled, subtitleLanguages.join(',')])

  // A <track> added after the video loaded isn't shown automatically (and
  // without the browser's own controls there's no CC menu), so turn it on.
  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    const apply = () => {
      const ours = trackRef.current?.track
      for (const track of Array.from(video.textTracks)) {
        track.mode = subtitlesEnabled && track === ours ? 'showing' : 'disabled'
      }
    }
    apply()
    const element = trackRef.current
    element?.addEventListener('load', apply)
    video.textTracks.addEventListener('addtrack', apply)
    return () => {
      element?.removeEventListener('load', apply)
      video.textTracks.removeEventListener('addtrack', apply)
    }
  }, [selectedSubtitle?.url, subtitlesEnabled, videoElementKey])

  return { selectedSubtitle, trackRef }
}
