/**
 * ArchivePlayer.tsx: plays one archive VOD. Never through /api/proxy: the
 * files are 8-40 GB. Safari and iOS get the server's on-demand HLS remux
 * (the MP4s keep their index at the end, which hangs AVPlayer); everything
 * else plays the MP4 straight from the archive's storage. The MP4 link lasts
 * 24 hours; if the player fails (expired link) a new one is requested once
 * and playback resumes where it stopped. If HLS fails, the MP4 takes over.
 *
 * A stitched entry (restarts and parts of one broadcast, 2+ files) has no single
 * MP4: it always plays the server's combined HLS playlist, natively in Safari/iOS
 * and through hls.js elsewhere, on one continuous timeline.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { archiveApi } from '../api/client'
import Hls from 'hls.js'
import { useWatchProgress } from '../hooks/useWatchProgress'
import type { ArchiveChainPart, HistoryModel } from '../types'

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

/**
 * Where to resume a stitched entry. The entry's own History row (under its first file) wins; otherwise a position
 * saved earlier on one of its files, when they were separate, becomes that file's offset on the combined timeline.
 */
export function chainResumeEntry(
  history: HistoryModel[], source: string, headKey: string, chain: ArchiveChainPart[] | null | undefined,
): Pick<HistoryModel, 'watchedSeconds'> | undefined {
  const own = history.find(h => h.videoId === `${source}:${headKey}`)
  if (!chain || chain.length < 2) return own
  // The head's old row is a position inside the first file, which is also the start of the chain
  let best = own && own.watchedSeconds > 10 ? own.watchedSeconds : 0
  if (own && own.watchedSeconds > 10) {
    const first = chain[0]
    if (own.watchedSeconds <= first.durationSec) best = own.watchedSeconds
  }
  for (const part of chain.slice(1)) {
    const entry = history.find(h => h.videoId === `${source}:${part.key}`)
    if (entry && entry.watchedSeconds > 10) best = Math.max(best, part.offsetSec + entry.watchedSeconds)
  }
  return best > 0 ? { watchedSeconds: best } : own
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
  const [linkMenu, setLinkMenu] = useState(false)

  const { data, isLoading, isError } = useQuery({
    queryKey: ['archive', 'play', source, key],
    queryFn: () => archiveApi.play(source, key),
    enabled: Boolean(source && key),
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
    retry: false,
  })

  const chain = data?.chain && data.chain.length > 1 ? data.chain : null
  const stitched = chain !== null

  useEffect(() => {
    retriedRef.current = false
    setFailed(false)
    setDuration(0)
    setReady(false)
    setLinkMenu(false)
    setUrl(data?.url ?? null)
    const canHls = prefersNativeHls() && Boolean(document.createElement('video').canPlayType('application/vnd.apple.mpegurl'))
    // A stitched entry only exists as HLS, so it is used even where the browser needs hls.js
    setHlsUrl(canHls || stitched ? data?.hlsUrl ?? null : null)
  }, [data?.url, data?.hlsUrl, key, stitched])

  // Browsers without native HLS play a stitched entry through hls.js (the element gets no src)
  const nativeHls = Boolean(typeof document !== 'undefined' && document.createElement('video').canPlayType('application/vnd.apple.mpegurl'))
  const viaHlsJs = stitched && !nativeHls && Hls.isSupported()
  const src = viaHlsJs ? undefined : hlsUrl ?? url

  useEffect(() => {
    const video = videoRef.current
    if (!viaHlsJs || !hlsUrl || !video) return
    const hls = new Hls()
    hls.on(Hls.Events.ERROR, (_e, err) => { if (err.fatal) setFailed(true) })
    hls.loadSource(hlsUrl)
    hls.attachMedia(video)
    return () => hls.destroy()
  }, [viaHlsJs, hlsUrl, key])

  const vod = data?.vod
  // History is kept under the entry's first file, so every link to the same entry shares one position
  const entryKey = vod?.key || key
  const info = vod ? {
    key: `${source}:${entryKey}`,
    title: vod.video.title,
    uploader: vod.video.uploader,
    thumbnailUrl: vod.video.thumbnailUrl,
    duration: duration || vod.video.duration,
    service: 'archive',
  } : null
  const resolveEntry = useCallback(
    (history: HistoryModel[]) => chainResumeEntry(history, source, entryKey, chain),
    [source, entryKey, chain],
  )
  const playingKey = src ?? (viaHlsJs ? hlsUrl ?? undefined : undefined)
  const { onTimeUpdate } = useWatchProgress(videoRef, info, { pendingPositionRef, elementKey: playingKey, sourceKey: playingKey, resolveEntry })

  // 403 = the link expired: ask for a new one once, then carry on from the same second
  // The remux failed or never answered (server busy, link expired, a proxy returning a page): carry on with the MP4 from the same second
  const fallbackToMp4 = useCallback(() => {
    // A stitched entry has no single MP4 to fall back to
    if (stitched) { setFailed(true); return }
    pendingPositionRef.current = videoRef.current?.currentTime ?? null
    setReady(false)
    setHlsUrl(null)
  }, [stitched])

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
  const copyLink = async (partLink?: string | null) => {
    if (stitched && partLink === undefined) { setLinkMenu(open => !open); return }
    const link = partLink ?? data?.publicUrl ?? url
    if (!link) return
    setLinkMenu(false)
    if (await copyText(link)) {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    }
  }

  if (isLoading) return <p className="p-6 text-neutral-400">Getting the video link…</p>
  if (isError || !vod) return <p className="p-6 text-red-400">Couldn't get this VOD from the archive.</p>

  const platform = vod.platform ? PLATFORMS[vod.platform] ?? vod.platform : null
  const details = [vod.video.uploader, vod.video.uploadDate, platform, stitched ? `${chain!.length} parts` : formatBytes(vod.sizeBytes)].filter(Boolean)

  return (
    <div className="p-4 md:p-6 max-w-6xl mx-auto space-y-3">
      {/* No crossOrigin attribute: the archive's storage sends no CORS headers */}
      <div className="relative">
      <video
        ref={videoRef}
        key={playingKey ?? 'none'}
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
        <div className="relative flex flex-wrap gap-3 text-sm">
          {isIos() && (
            <a href={vlcStreamLink(stitched && hlsUrl ? new URL(hlsUrl, window.location.origin).href : url)}
              className="px-3 py-1.5 rounded bg-neutral-800 hover:bg-neutral-700">
              Open in VLC
            </a>
          )}
          <button type="button" onClick={() => copyLink()} aria-expanded={stitched ? linkMenu : undefined}
            className="px-3 py-1.5 rounded bg-neutral-800 hover:bg-neutral-700">
            Copy video link{stitched ? ' ▾' : ''}
          </button>
          {stitched && linkMenu && chain && (
            <div role="menu" className="absolute top-full left-0 mt-1 z-40 min-w-40 rounded bg-neutral-800 shadow-lg py-1">
              {chain.map((part, i) => (
                <button key={part.key} type="button" role="menuitem" onClick={() => copyLink(part.publicUrl ?? null)}
                  className="block w-full text-left px-3 py-1.5 hover:bg-neutral-700">
                  Part {i + 1} of {chain.length}
                </button>
              ))}
            </div>
          )}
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
