/**
 * Plays a video saved on this device. Needs no connection at all.
 */
import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { savedVideoFile } from '../offline/files'
import { sponsorSkips } from '../player/skipRules'
import { useAppStore } from '../store/useAppStore'
import { useOfflineStore } from '../offline/useOfflineStore'
import type { OfflineItem } from '../offline/types'
import { LoadingSpinner } from '../components/common'

const positionKey = (id: string) => `chrupipe:offline-position:${id}`

function readPosition(id: string): number {
  try { return Number(localStorage.getItem(positionKey(id))) || 0 } catch { return 0 }
}

function savePosition(id: string, seconds: number) {
  try {
    if (seconds > 0) localStorage.setItem(positionKey(id), String(Math.floor(seconds)))
    else localStorage.removeItem(positionKey(id))
  } catch { /* resume just won't work */ }
}

export default function OfflineVideo() {
  const id = useParams().id ?? ''
  const loaded = useOfflineStore(s => s.loaded)
  const [file, setFile] = useState<{ url: string; item: OfflineItem } | null | undefined>(undefined)
  const videoRef = useRef<HTMLVideoElement>(null)

  useEffect(() => {
    if (!loaded) return
    let link = ''
    let cancelled = false
    savedVideoFile(id).then(found => {
      if (cancelled) { if (found) URL.revokeObjectURL(found.url); return }
      link = found?.url ?? ''
      setFile(found)
    }, () => { if (!cancelled) setFile(null) })
    return () => { cancelled = true; if (link) URL.revokeObjectURL(link) }
  }, [id, loaded])

  // Carry on where you stopped watching
  useEffect(() => {
    const video = videoRef.current
    if (!video || !file) return
    let lastSaved = 0
    const onLoaded = () => {
      const saved = readPosition(id)
      if (saved > 5 && saved < video.duration - 10) video.currentTime = saved
    }
    // SponsorBlock segments kept with the video, with the Watch page's settings
    const prefs = useAppStore.getState()
    const skips = sponsorSkips('video', prefs, file.item.segments ?? [])
    const onTime = () => {
      const t = video.currentTime
      const skip = skips.find(s => t >= s.start && t < s.end - 0.5)
      if (skip) {
        if (skip.end >= video.duration - 1) { video.currentTime = video.duration; return }
        video.currentTime = skip.end
        return
      }
      if (Math.abs(video.currentTime - lastSaved) >= 5) {
        lastSaved = video.currentTime
        savePosition(id, video.currentTime)
      }
    }
    const onEnded = () => savePosition(id, 0)
    video.addEventListener('loadedmetadata', onLoaded)
    video.addEventListener('timeupdate', onTime)
    video.addEventListener('ended', onEnded)
    return () => {
      video.removeEventListener('loadedmetadata', onLoaded)
      video.removeEventListener('timeupdate', onTime)
      video.removeEventListener('ended', onEnded)
    }
  }, [file, id])

  return (
    <div className="mx-auto max-w-5xl p-0 md:p-6">
      <Link to="/offline" className="flex items-center gap-1.5 px-4 py-3 text-sm text-neutral-400 hover:text-primary md:px-0">
        <ArrowLeft size={16} /> On this device
      </Link>
      {file === undefined ? (
        <LoadingSpinner />
      ) : file === null ? (
        <p className="px-4 py-10 text-center text-sm text-neutral-400">
          This video isn't on this device (any more). <Link to="/offline" className="text-red-400">See what is</Link>.
        </p>
      ) : (
        <>
          <video
            ref={videoRef}
            src={file.url}
            controls
            playsInline
            autoPlay
            className="aspect-video w-full bg-black md:rounded-xl"
          />
          <div className="px-4 py-3 md:px-0">
            <h1 className="text-lg font-semibold">{file.item.title}</h1>
            <p className="text-sm text-neutral-400">{file.item.artist}</p>
          </div>
        </>
      )}
    </div>
  )
}
