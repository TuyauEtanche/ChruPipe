/**
 * PlayerControls.tsx
 *
 * ChruPipe's own video controls, drawn over the <video> element in place of
 * the browser's built-in ones, so SponsorBlock segments can be shown right
 * on the progress bar.
 *
 * iOS notes (the main target):
 *  - iPhone Safari can't put a web page element in real fullscreen (only the
 *    bare <video>, which brings back Apple's own controls). So on iPhone the
 *    fullscreen button fills the screen with the player instead, keeping these
 *    controls and the SponsorBlock colours. Added to the Home Screen, that's
 *    edge to edge.
 *  - Turning a phone sideways fills the screen with the player, and turning it
 *    back restores the page (in a Safari tab, Safari's own bars may remain).
 *  - iOS doesn't let pages change the volume, so only the mute button shows.
 *  - AirPlay and picture-in-picture buttons appear when the device supports them.
 *  - Tap the video to show/hide the controls; double-tap the left or right
 *    third to jump back/forward 10 seconds.
 *  - Desktop: click to play/pause, double-click for fullscreen.
 *
 * Keyboard (desktop): Space/K play-pause, ←/→ 5s, J/L 10s, F fullscreen, M mute,
 * C subtitles.
 */

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'
import {
  Play, Pause, Volume2, VolumeX, Maximize, Minimize, PictureInPicture2, Airplay, Loader2,
  RotateCcw, RotateCw, Subtitles,
} from 'lucide-react'
import clsx from 'clsx'
import type { SponsorSegment } from '../../api/sponsorblock'
import type { Chapter } from '../../types'
import { chapterAt } from '../../utils/chapters'
import { SPONSOR_COLORS } from './SponsorBlockTrack'
import { isPhone, watchRotation } from '../../utils/rotateFullscreen'

type WebKitVideo = HTMLVideoElement & {
  webkitShowPlaybackTargetPicker?: () => void
  webkitSupportsPresentationMode?: (mode: string) => boolean
  webkitSetPresentationMode?: (mode: string) => void
  webkitPresentationMode?: string
}

interface Props {
  videoRef: RefObject<HTMLVideoElement>
  /** Changes whenever the <video> element is recreated, so listeners re-attach */
  videoKey: string
  /** Element that goes fullscreen: the player and everything drawn over it */
  shellRef: RefObject<HTMLDivElement>
  fullscreen: boolean
  onFullscreenChange: (fullscreen: boolean) => void
  segments?: SponsorSegment[]
  /** CC button, shown when the video has subtitles */
  captions?: { on: boolean; toggle: () => void }
  /** Chapters: marked on the progress bar, current one named next to the time */
  chapters?: Chapter[]
}

const HIDE_AFTER_MS = 3000

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00'
  const s = Math.floor(seconds)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = String(s % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`
}

// iOS ignores programmatic volume changes; detect it once
const isIOS = typeof navigator !== 'undefined' &&
  (/iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1))

export default function PlayerControls({
  videoRef, videoKey, shellRef, fullscreen, onFullscreenChange, segments = [], captions, chapters = [],
}: Props) {
  const [paused, setPaused] = useState(true)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [buffered, setBuffered] = useState(0)
  const [waiting, setWaiting] = useState(false)
  const [muted, setMuted] = useState(false)
  const [volume, setVolume] = useState(1)
  const [visible, setVisible] = useState(true)
  const [scrubTime, setScrubTime] = useState<number | null>(null)
  const [canAirPlay, setCanAirPlay] = useState(false)
  const [seekFlash, setSeekFlash] = useState<'back' | 'forward' | null>(null)
  const hideTimer = useRef<number>()
  const lastTap = useRef<{ time: number; x: number } | null>(null)
  const singleTapTimer = useRef<number>()
  const barRef = useRef<HTMLDivElement>(null)

  // ── Keep state in sync with the <video> element ────────────────────────
  useEffect(() => {
    const video = videoRef.current as WebKitVideo | null
    if (!video) return
    const sync = () => {
      setPaused(video.paused)
      setTime(video.currentTime)
      setDuration(Number.isFinite(video.duration) ? video.duration : 0)
      setMuted(video.muted)
      setVolume(video.volume)
      if (video.buffered.length) {
        // The buffered range containing the playhead (or the last one)
        let end = video.buffered.end(video.buffered.length - 1)
        for (let i = 0; i < video.buffered.length; i++) {
          if (video.buffered.start(i) <= video.currentTime && video.currentTime <= video.buffered.end(i)) {
            end = video.buffered.end(i)
          }
        }
        setBuffered(end)
      }
    }
    const onWaiting = () => setWaiting(true)
    const onPlaying = () => { setWaiting(false); sync() }
    const events = ['play', 'pause', 'timeupdate', 'durationchange', 'loadedmetadata', 'progress', 'volumechange', 'seeked', 'ended']
    events.forEach(e => video.addEventListener(e, sync))
    video.addEventListener('waiting', onWaiting)
    video.addEventListener('playing', onPlaying)
    video.addEventListener('canplay', onPlaying)

    const onAirPlay = (e: Event) => setCanAirPlay((e as Event & { availability?: string }).availability === 'available')
    video.addEventListener('webkitplaybacktargetavailabilitychanged', onAirPlay)
    sync()
    return () => {
      events.forEach(e => video.removeEventListener(e, sync))
      video.removeEventListener('waiting', onWaiting)
      video.removeEventListener('playing', onPlaying)
      video.removeEventListener('canplay', onPlaying)
      video.removeEventListener('webkitplaybacktargetavailabilitychanged', onAirPlay)
    }
  }, [videoRef, videoKey])

  // ── Auto-hide while playing ────────────────────────────────────────────
  const poke = useCallback(() => {
    setVisible(true)
    window.clearTimeout(hideTimer.current)
    hideTimer.current = window.setTimeout(() => {
      if (!videoRef.current?.paused) setVisible(false)
    }, HIDE_AFTER_MS)
  }, [videoRef])

  useEffect(() => {
    if (paused) {
      setVisible(true)
      window.clearTimeout(hideTimer.current)
    } else {
      poke()
    }
  }, [paused, poke])

  useEffect(() => () => {
    window.clearTimeout(hideTimer.current)
    window.clearTimeout(singleTapTimer.current)
  }, [])

  // ── Actions ─────────────────────────────────────────────────────────────
  const togglePlay = useCallback(() => {
    const video = videoRef.current
    if (!video) return
    if (video.paused || video.ended) void video.play().catch(() => {})
    else video.pause()
  }, [videoRef])

  const seekBy = useCallback((delta: number) => {
    const video = videoRef.current
    if (!video) return
    const end = Number.isFinite(video.duration) ? video.duration : Infinity
    video.currentTime = Math.min(end, Math.max(0, video.currentTime + delta))
    setSeekFlash(delta < 0 ? 'back' : 'forward')
    window.setTimeout(() => setSeekFlash(null), 500)
  }, [videoRef])

  const toggleMute = useCallback(() => {
    const video = videoRef.current
    if (!video) return
    video.muted = !video.muted
    if (!video.muted && video.volume === 0) video.volume = 0.5
  }, [videoRef])

  const enterFullscreen = useCallback(() => {
    const shell = shellRef.current
    if (!shell) return
    // Marked on the element, which outlives these controls while the next video loads
    const fill = () => { shell.dataset.fill = 'true'; onFullscreenChange(true) }
    if (shell.requestFullscreen && document.fullscreenEnabled) {
      delete shell.dataset.fill
      shell.requestFullscreen().catch(fill)
    } else {
      fill() // iPhone: fill the window instead
    }
  }, [shellRef, onFullscreenChange])

  const exitFullscreen = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen()
    else onFullscreenChange(false) // leaving the iPhone-style fallback
  }, [onFullscreenChange])

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement || fullscreen) exitFullscreen()
    else enterFullscreen()
  }, [fullscreen, enterFullscreen, exitFullscreen])

  // Phones: turning sideways fills the screen, turning back restores the page
  const rotateRef = useRef<(landscape: boolean) => void>(() => {})
  rotateRef.current = landscape => {
    const video = videoRef.current as WebKitVideo | null
    // The video is floating (PiP) or in Apple's own player: leave it there
    if (!video || (video.webkitPresentationMode ?? 'inline') !== 'inline') return
    if (!landscape) {
      if (fullscreen || document.fullscreenElement) exitFullscreen()
      return
    }
    const focused = document.activeElement?.tagName
    if (fullscreen || document.fullscreenElement || focused === 'INPUT' || focused === 'TEXTAREA') return
    enterFullscreen()
  }
  useEffect(() => (isPhone() ? watchRotation(landscape => rotateRef.current(landscape)) : undefined), [])

  // Track real fullscreen (Esc, browser UI)
  useEffect(() => {
    const onChange = () => onFullscreenChange(document.fullscreenElement === shellRef.current)
    document.addEventListener('fullscreenchange', onChange)
    return () => document.removeEventListener('fullscreenchange', onChange)
  }, [shellRef, onFullscreenChange])

  // The real fullscreen is the truth: when a video ends or the next one loads the
  // browser can leave it without telling us, so check, and drop a stale flag.
  // (Only where real fullscreen exists; iPhone's fill-the-window fallback stays.)
  useEffect(() => {
    const video = videoRef.current
    const sync = () => {
      const real = Boolean(shellRef.current?.requestFullscreen && document.fullscreenEnabled)
      if (fullscreen && real && !shellRef.current?.dataset.fill && document.fullscreenElement !== shellRef.current) {
        onFullscreenChange(false)
      }
    }
    sync()
    video?.addEventListener('ended', sync)
    return () => video?.removeEventListener('ended', sync)
  }, [videoRef, shellRef, videoKey, fullscreen, onFullscreenChange])

  // While the fallback fullscreen is on, stop the page behind it scrolling
  useEffect(() => {
    if (!fullscreen || document.fullscreenElement) return
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = previous }
  }, [fullscreen])

  const canPiP = typeof document !== 'undefined' && (
    document.pictureInPictureEnabled ||
    Boolean((videoRef.current as WebKitVideo | null)?.webkitSupportsPresentationMode?.('picture-in-picture'))
  )

  const togglePiP = useCallback(async () => {
    const video = videoRef.current as WebKitVideo | null
    if (!video) return
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture()
      else if (video.requestPictureInPicture) await video.requestPictureInPicture()
      else if (video.webkitSetPresentationMode) {
        video.webkitSetPresentationMode(video.webkitPresentationMode === 'picture-in-picture' ? 'inline' : 'picture-in-picture')
      }
    } catch { /* not allowed right now */ }
  }, [videoRef])

  const showAirPlay = () => (videoRef.current as WebKitVideo | null)?.webkitShowPlaybackTargetPicker?.()

  // ── Keyboard shortcuts ──────────────────────────────────────────────────
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) return
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const actions: Record<string, () => void> = {
        ' ': togglePlay, k: togglePlay,
        ArrowLeft: () => seekBy(-5), ArrowRight: () => seekBy(5),
        j: () => seekBy(-10), l: () => seekBy(10),
        f: toggleFullscreen, m: toggleMute,
        ...(captions ? { c: captions.toggle } : {}),
        Escape: () => { if (fullscreen && !document.fullscreenElement) onFullscreenChange(false) },
      }
      const action = actions[e.key.length === 1 ? e.key.toLowerCase() : e.key]
      if (!action) return
      // Space on a focused button would click it as well; let ours win
      e.preventDefault()
      action()
      poke()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [togglePlay, seekBy, toggleFullscreen, toggleMute, poke, fullscreen, onFullscreenChange, captions])

  // ── Tapping / clicking the video area ───────────────────────────────────
  const onSurfacePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const x = (e.clientX - rect.left) / rect.width
    const now = Date.now()
    const previous = lastTap.current
    lastTap.current = { time: now, x }

    const isDouble = previous !== null && now - previous.time < 300

    // Mouse: double-click anywhere → fullscreen (like YouTube).
    // Use the arrow keys (or J/L) to skip on desktop.
    if (isDouble && e.pointerType === 'mouse') {
      window.clearTimeout(singleTapTimer.current)
      lastTap.current = null
      toggleFullscreen()
      poke()
      return
    }

    // Touch: double tap on the sides → jump 10s
    if (isDouble && (x < 1 / 3 || x > 2 / 3)) {
      window.clearTimeout(singleTapTimer.current)
      lastTap.current = null
      seekBy(x < 1 / 3 ? -10 : 10)
      poke()
      return
    }

    window.clearTimeout(singleTapTimer.current)
    singleTapTimer.current = window.setTimeout(() => {
      if (e.pointerType === 'mouse') {
        togglePlay()
        poke()
      } else if (visible && !videoRef.current?.paused) {
        setVisible(false) // touch: tap toggles the controls
      } else {
        poke()
      }
    }, e.pointerType === 'mouse' ? 200 : 250)
  }

  // ── Progress bar scrubbing ──────────────────────────────────────────────
  const timeAt = (clientX: number) => {
    const bar = barRef.current
    if (!bar || !duration) return 0
    const rect = bar.getBoundingClientRect()
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width)) * duration
  }
  const onBarDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!duration) return
    e.currentTarget.setPointerCapture(e.pointerId)
    setScrubTime(timeAt(e.clientX))
    poke()
  }
  const onBarMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (scrubTime === null) return
    setScrubTime(timeAt(e.clientX))
    poke()
  }
  const onBarUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (scrubTime === null) return
    const target = timeAt(e.clientX)
    setScrubTime(null)
    if (videoRef.current) videoRef.current.currentTime = target
    setTime(target)
  }

  const shownTime = scrubTime ?? time
  const currentChapter = chapterAt(chapters, shownTime)
  const pct = (seconds: number) => (duration > 0 ? Math.min(100, Math.max(0, (seconds / duration) * 100)) : 0)
  const isLive = duration === 0 && !paused

  const button = 'p-2 rounded-full text-white/90 hover:text-white hover:bg-white/10 transition-colors'

  return (
    <div
      className={clsx('absolute inset-0 select-none', !visible && 'cursor-none')}
      onPointerMove={e => { if (e.pointerType === 'mouse') poke() }}
    >
      {/* Tap surface (behind the control bar) */}
      <div className="absolute inset-0" onPointerUp={onSurfacePointerUp} />

      {/* Centre: buffering spinner, or a big play button while paused */}
      <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
        {waiting && !paused ? (
          <Loader2 size={44} className="animate-spin text-white/90" />
        ) : paused && visible ? (
          <button
            type="button"
            onClick={togglePlay}
            className="pointer-events-auto rounded-full bg-black/60 p-4 text-white"
            aria-label="Play"
          >
            <Play size={32} fill="currentColor" />
          </button>
        ) : null}
      </div>

      {/* Double-tap feedback */}
      {seekFlash && (
        <div
          className={clsx(
            'pointer-events-none absolute top-1/2 -translate-y-1/2 rounded-full bg-black/60 p-3 text-white',
            seekFlash === 'back' ? 'left-[12%]' : 'right-[12%]',
          )}
        >
          {seekFlash === 'back' ? <RotateCcw size={24} /> : <RotateCw size={24} />}
        </div>
      )}

      {/* Bottom control bar */}
      <div
        className={clsx(
          'absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/40 to-transparent',
          'pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] pt-8 pb-[max(0.25rem,env(safe-area-inset-bottom))] transition-opacity duration-200',
          visible ? 'opacity-100' : 'pointer-events-none opacity-0',
        )}
      >
        {/* Progress bar: tall invisible hit area, thin visible track */}
        {!isLive && (
          <div
            ref={barRef}
            role="slider"
            aria-label="Seek"
            aria-valuemin={0}
            aria-valuemax={Math.round(duration)}
            aria-valuenow={Math.round(shownTime)}
            aria-valuetext={`${formatTime(shownTime)} of ${formatTime(duration)}`}
            tabIndex={0}
            className="group relative flex h-5 cursor-pointer touch-none items-center"
            onPointerDown={onBarDown}
            onPointerMove={onBarMove}
            onPointerUp={onBarUp}
            onPointerCancel={() => setScrubTime(null)}
          >
            <div
              className={clsx(
                'relative w-full overflow-hidden rounded-full bg-white/25 transition-[height]',
                scrubTime !== null ? 'h-1.5' : 'h-1 group-hover:h-1.5',
              )}
            >
              <div className="absolute inset-y-0 left-0 bg-white/40" style={{ width: `${pct(buffered)}%` }} />
              <div className="absolute inset-y-0 left-0 bg-red-600" style={{ width: `${pct(shownTime)}%` }} />
              {/* Chapter boundaries: small gaps in the bar, as on YouTube */}
              {chapters.slice(1).map(ch => (
                <div
                  key={ch.start}
                  className="absolute inset-y-0 w-[3px] -translate-x-1/2 bg-black/70"
                  style={{ left: `${pct(ch.start)}%` }}
                />
              ))}
              {/* SponsorBlock segments, on top so they stay visible once played */}
              {segments.map(seg => (
                <div
                  key={seg.UUID}
                  className="absolute inset-y-0"
                  title={seg.category}
                  style={{
                    left: `${pct(seg.startTime)}%`,
                    width: `max(2px, ${pct(seg.endTime) - pct(seg.startTime)}%)`,
                    background: SPONSOR_COLORS[seg.category],
                  }}
                />
              ))}
            </div>
            {/* Thumb */}
            <div
              className={clsx(
                'pointer-events-none absolute h-3.5 w-3.5 -translate-x-1/2 rounded-full bg-red-600 transition-transform',
                scrubTime !== null ? 'scale-100' : 'scale-0 group-hover:scale-100',
                // Always visible on touch screens so it's clear the bar can be dragged
                '[@media(hover:none)]:scale-100',
              )}
              style={{ left: `${pct(shownTime)}%` }}
            />
            {/* Time preview while scrubbing */}
            {scrubTime !== null && (
              <div
                className="pointer-events-none absolute -top-7 -translate-x-1/2 rounded bg-black/80 px-1.5 py-0.5 text-xs font-mono text-white"
                style={{ left: `${pct(scrubTime)}%` }}
              >
                {formatTime(scrubTime)}
              </div>
            )}
          </div>
        )}

        <div className="flex items-center gap-1">
          <button type="button" onClick={togglePlay} className={button} aria-label={paused ? 'Play' : 'Pause'}>
            {paused ? <Play size={20} fill="currentColor" /> : <Pause size={20} fill="currentColor" />}
          </button>

          <button type="button" onClick={toggleMute} className={button} aria-label={muted ? 'Unmute' : 'Mute'}>
            {muted || volume === 0 ? <VolumeX size={20} /> : <Volume2 size={20} />}
          </button>
          {!isIOS && (
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={muted ? 0 : volume}
              onChange={e => {
                const video = videoRef.current
                if (!video) return
                video.volume = Number(e.target.value)
                video.muted = video.volume === 0
              }}
              aria-label="Volume"
              className="hidden w-20 accent-white sm:block"
            />
          )}

          <span className="ml-2 font-mono text-xs text-white/90 tabular-nums">
            {isLive ? 'LIVE' : `${formatTime(shownTime)} / ${formatTime(duration)}`}
          </span>
          {currentChapter && (
            <span className="ml-2 min-w-0 truncate text-xs text-white/80" title={currentChapter.title}>
              · {currentChapter.title}
            </span>
          )}

          <div className="flex-1" />

          {captions && (
            <button
              type="button"
              onClick={captions.toggle}
              className={clsx(button, captions.on && 'text-white')}
              aria-label={captions.on ? 'Turn subtitles off' : 'Turn subtitles on'}
              aria-pressed={captions.on}
            >
              <span className="relative block">
                <Subtitles size={20} />
                {captions.on && <span className="absolute -bottom-1.5 inset-x-0.5 h-0.5 rounded bg-red-600" />}
              </span>
            </button>
          )}
          {canAirPlay && (
            <button type="button" onClick={showAirPlay} className={button} aria-label="AirPlay">
              <Airplay size={20} />
            </button>
          )}
          {canPiP && (
            <button type="button" onClick={() => void togglePiP()} className={button} aria-label="Picture in picture">
              <PictureInPicture2 size={20} />
            </button>
          )}
          <button
            type="button"
            onClick={toggleFullscreen}
            className={button}
            aria-label={fullscreen ? 'Exit full screen' : 'Full screen'}
          >
            {fullscreen ? <Minimize size={20} /> : <Maximize size={20} />}
          </button>
        </div>
      </div>
    </div>
  )
}
