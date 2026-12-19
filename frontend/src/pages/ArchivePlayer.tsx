/**
 * ArchivePlayer.tsx: plays one archive VOD. Never through /api/proxy: the
 * files are 8-40 GB. Safari and iOS get the server's on-demand HLS remux
 * (the MP4s keep their index at the end, which hangs AVPlayer); everything
 * else plays the MP4 straight from the archive's storage. The MP4 link lasts
 * 24 hours; if the player fails (expired link) a new one is requested once
 * and playback resumes where it stopped. If HLS fails, the MP4 takes over.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { archiveApi } from '../api/client'
import { useWatchProgress } from '../hooks/useWatchProgress'

const PLATFORMS: Record<string, string> = { kick: 'Kick', twitch: 'Twitch', both: 'Kick → Twitch' }

export function formatBytes(bytes: number): string {
  if (bytes <= 0) return ''
  const gb = bytes / 1024 ** 3
  return gb >= 1 ? `${gb.toFixed(1)} GB` : `${Math.round(bytes / 1024 ** 2)} MB`
}

/** VLC's x-callback link that streams a URL (VLC for iOS/Android) */
export function vlcStreamLink(mp4Url: string): string {
  return `vlc-x-callback://x-callback-url/stream?url=${encodeURIComponent(mp4Url)}`
}

export function isIos(nav: Pick<Navigator, 'userAgent' | 'platform' | 'maxTouchPoints'> = navigator): boolean {
  return /iPad|iPhone|iPod/.test(nav.userAgent) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1)
}

export const HLS_START_TIMEOUT_MS = 25_000

/** Safari (iOS, iPadOS, macOS) plays HLS natively; other browsers keep the MP4 */
export function prefersNativeHls(nav: Pick<Navigator, 'userAgent' | 'platform' | 'maxTouchPoints'> = navigator): boolean {
  if (isIos(nav)) return true
  return /Safari\//.test(nav.userAgent) && !/Chrome|Chromium|CriOS|Edg|OPR|Android|Firefox|FxiOS/.test(nav.userAgent)
}

/** Copies text; the Clipboard API first, then a selected textarea (older iOS, plain-http addresses), then a prompt. Returns whether it copied. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch { /* fall through */ }
  try {
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.style.cssText = 'position:fixed;top:0;left:0;opacity:0'
    document.body.appendChild(area)
    area.focus()
    area.select()
    area.setSelectionRange(0, text.length)
    const ok = document.execCommand('copy')
    document.body.removeChild(area)
    if (ok) return true
  } catch { /* fall through */ }
  window.prompt('Copy this video link', text)
  return false
}

export default function ArchivePlayer() {
  const { source = '', '*': key = '' } = useParams()
  const videoRef = useRef<HTMLVideoElement>(null)
  const pendingPositionRef = useRef<number | null>(null)
  const retriedRef = useRef(false)
  const [url, setUrl] = useState<string | null>(null)
  const [hlsUrl, setHlsUrl] = useState<string | null>(null)
  const [ready, setReady] = useState(false)
  const [playNonce, setPlayNonce] = useState(0)
  const [failed, setFailed] = useState(false)
  const [duration, setDuration] = useState(0)
  const [copied, setCopied] = useState(false)

  const { data, isLoading, isError } = useQuery({
    queryKey: ['archive', 'play', source, key],
    queryFn: () => archiveApi.play(source, key),
    enabled: Boolean(source && key),
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
    retry: false,
  })

  useEffect(() => {
    retriedRef.current = false
    setFailed(false)
    setDuration(0)
    setReady(false)
    setUrl(data?.url ?? null)
    const canHls = prefersNativeHls() && Boolean(document.createElement('video').canPlayType('application/vnd.apple.mpegurl'))
    setHlsUrl(canHls ? data?.hlsUrl ?? null : null)
  }, [data?.url, data?.hlsUrl, key])

  const src = hlsUrl ?? url

  const vod = data?.vod
  const info = vod ? {
    key: `${source}:${key}`,
    title: vod.video.title,
    uploader: vod.video.uploader,
    thumbnailUrl: vod.video.thumbnailUrl,
    duration: duration || vod.video.duration,
    service: 'archive',
  } : null
  const { onTimeUpdate } = useWatchProgress(videoRef, info, { pendingPositionRef, elementKey: src ?? undefined, sourceKey: src ?? undefined })

  // 403 = the link expired: ask for a new one once, then carry on from the same second
  // The remux failed or never answered (server busy, link expired, a proxy returning a page): carry on with the MP4 from the same second
  const fallbackToMp4 = useCallback(() => {
    pendingPositionRef.current = videoRef.current?.currentTime ?? null
    setReady(false)
    setHlsUrl(null)
  }, [])

  // AVPlayer never reports an error for a playlist URL that answers with the wrong thing, so give HLS
  // HLS_START_TIMEOUT_MS from when it is set (or from the first press of play) to reach loadedmetadata
  useEffect(() => {
    if (!hlsUrl || ready || failed) return
    const timer = window.setTimeout(fallbackToMp4, HLS_START_TIMEOUT_MS)
    return () => window.clearTimeout(timer)
  }, [hlsUrl, ready, failed, playNonce, fallbackToMp4])

  const onError = useCallback(async () => {
    if (hlsUrl) { fallbackToMp4(); return }
    if (retriedRef.current) { setFailed(true); return }
    retriedRef.current = true
    pendingPositionRef.current = videoRef.current?.currentTime ?? null
    try {
      const fresh = await archiveApi.play(source, key, true)
      setUrl(fresh.url)
    } catch {
      setFailed(true)
    }
  }, [source, key, hlsUrl, fallbackToMp4])

  const onLoadedMetadata = () => {
    const video = videoRef.current
    if (!video) return
    setReady(true)
    if (Number.isFinite(video.duration)) setDuration(Math.floor(video.duration))
    if (pendingPositionRef.current !== null) {
      video.currentTime = pendingPositionRef.current
      pendingPositionRef.current = null
    }
  }

  // Share the permanent archive link; the signed link only works for 24 h and breaks if anything rewrites its &
  const copyLink = async () => {
    const link = data?.publicUrl ?? url
    if (!link) return
    if (await copyText(link)) {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    }
  }

  if (isLoading) return <p className="p-6 text-neutral-400">Getting the video link…</p>
  if (isError || !vod) return <p className="p-6 text-red-400">Couldn't get this VOD from the archive.</p>

  const platform = vod.platform ? PLATFORMS[vod.platform] ?? vod.platform : null
  const details = [vod.video.uploader, vod.video.uploadDate, platform, formatBytes(vod.sizeBytes)].filter(Boolean)

  return (
    <div className="p-4 md:p-6 max-w-6xl mx-auto space-y-3">
      {/* No crossOrigin attribute: the archive's storage sends no CORS headers */}
      <div className="relative">
      <video
        ref={videoRef}
        key={src ?? 'none'}
        src={src ?? undefined}
        controls
        preload="metadata"
        playsInline
        className="w-full aspect-video bg-black rounded-lg"
        onTimeUpdate={onTimeUpdate}
        onLoadedMetadata={onLoadedMetadata}
        onError={onError}
        onPlay={() => { if (hlsUrl && !ready) setPlayNonce(n => n + 1) }}
      />
      {hlsUrl && !ready && !failed && (
        <div className="absolute inset-0 flex items-center justify-center rounded-lg bg-black/60 text-neutral-200 pointer-events-none">
          Preparing video…
        </div>
      )}
      </div>
      {url && (
        <div className="flex flex-wrap gap-3 text-sm">
          {isIos() && (
            <a href={vlcStreamLink(url)} className="px-3 py-1.5 rounded bg-neutral-800 hover:bg-neutral-700">
              Open in VLC
            </a>
          )}
          <button type="button" onClick={copyLink} className="px-3 py-1.5 rounded bg-neutral-800 hover:bg-neutral-700">
            Copy video link
          </button>
        </div>
      )}
      {copied && (
        <div role="status" className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded bg-neutral-100 text-neutral-900 text-sm shadow-lg">
          Copied
        </div>
      )}
      {failed && <p className="text-red-400 text-sm">The video wouldn't load. Try again in a moment.</p>}
      <h1 className="text-xl font-bold break-words">{vod.video.title}</h1>
      {vod.originalTitle && vod.originalTitle !== vod.video.title && (
        <p className="text-sm text-neutral-400 break-words">{vod.originalTitle}</p>
      )}
      <p className="text-sm text-neutral-500">{details.join(' · ')}</p>
      {vod.youtubeUrl && (
        <a href={vod.youtubeUrl} target="_blank" rel="noopener noreferrer"
          className="inline-block text-sm text-red-400 hover:underline">
          Watch on YouTube (may be muted)
        </a>
      )}
    </div>
  )
}
