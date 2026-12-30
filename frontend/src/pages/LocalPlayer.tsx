/**
 * LocalPlayer.tsx
 *
 * Plays a completed download straight from the server's disk. Nothing here
 * talks to YouTube, so it keeps working during an internet outage as long as
 * the ChruPipe server itself is reachable (e.g. on your home network).
 */

import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, Download } from 'lucide-react'
import { useDownload } from '../hooks'
import { downloadApi } from '../api/client'
import { LoadingSpinner, ErrorMessage } from '../components/common'

const positionKey = (id: number) => `chrupipe:local-position:${id}`

function readSavedPosition(id: number): number {
  try {
    return Number(localStorage.getItem(positionKey(id))) || 0
  } catch {
    return 0
  }
}

function savePosition(id: number, seconds: number) {
  try {
    if (seconds > 0) localStorage.setItem(positionKey(id), String(Math.floor(seconds)))
    else localStorage.removeItem(positionKey(id))
  } catch {
    // storage unavailable; resume just won't work
  }
}

export default function LocalPlayer() {
  const id = Number(useParams().id)
  const { data: download, isLoading, isError, refetch } = useDownload(id)
  const mediaRef = useRef<HTMLVideoElement & HTMLAudioElement>(null)
  const [unsupported, setUnsupported] = useState(false)

  // Remember where playback stopped so reopening the video resumes there.
  useEffect(() => {
    const media = mediaRef.current
    if (!media) return
    let lastSaved = 0
    const onLoaded = () => {
      const saved = readSavedPosition(id)
      if (saved > 5 && saved < media.duration - 10) media.currentTime = saved
    }
    const onTime = () => {
      if (Math.abs(media.currentTime - lastSaved) >= 5) {
        lastSaved = media.currentTime
        savePosition(id, media.currentTime)
      }
    }
    const onEnded = () => savePosition(id, 0)
    media.addEventListener('loadedmetadata', onLoaded)
    media.addEventListener('timeupdate', onTime)
    media.addEventListener('ended', onEnded)
    return () => {
      media.removeEventListener('loadedmetadata', onLoaded)
      media.removeEventListener('timeupdate', onTime)
      media.removeEventListener('ended', onEnded)
    }
  }, [id, download?.id])

  if (isLoading) return <LoadingSpinner />
  if (isError || !download) return <ErrorMessage message="Could not load this download." onRetry={refetch} />
  if (download.status !== 'COMPLETED') {
    return <ErrorMessage message="This download hasn't finished yet." onRetry={refetch} />
  }

  const src = downloadApi.getPlayUrl(download.id)
  const onError = () => {
    // MEDIA_ERR_SRC_NOT_SUPPORTED: the browser can't decode this container/codec
    if (mediaRef.current?.error?.code === 4) setUnsupported(true)
  }

  return (
    <div className="p-6 max-w-5xl mx-auto">
      <Link to="/downloads" className="inline-flex items-center gap-2 text-sm text-neutral-400 hover:text-neutral-200 mb-4">
        <ArrowLeft size={16} /> Downloads
      </Link>

      {download.isAudioOnly ? (
        <audio ref={mediaRef} data-local-player src={src} controls autoPlay onError={onError} className="w-full" />
      ) : (
        <video
          ref={mediaRef}
          src={src}
          controls
          autoPlay
          playsInline
          onError={onError}
          className="w-full aspect-video bg-black rounded-xl"
        >
          {download.hasSubtitles && (
            <track
              kind="subtitles"
              src={downloadApi.getSubtitlesUrl(download.id)}
              srcLang={download.subtitleLanguage ?? undefined}
              label={download.subtitleLanguage ?? 'Subtitles'}
              default
            />
          )}
        </video>
      )}

      {unsupported && (
        <p className="mt-3 text-sm text-amber-400">
          This browser can't play this file's format. Use "Save file" and open it in a player like VLC.
        </p>
      )}

      <div className="mt-4 flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold line-clamp-2">{download.title}</h1>
          <p className="text-sm text-neutral-400 mt-1">{download.uploader} · {download.quality}</p>
        </div>
        <a
          href={downloadApi.getFileUrl(download.id)}
          download
          className="shrink-0 inline-flex items-center gap-2 rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2 text-sm text-neutral-200 hover:bg-neutral-800"
        >
          <Download size={16} /> Save file
        </a>
      </div>
    </div>
  )
}
