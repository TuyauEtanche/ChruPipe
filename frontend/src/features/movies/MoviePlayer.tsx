/**
 * The film and episode player. The <video> is always there, so a tap on Play (and the next episode)
 * starts it on the same element (#241). It plays a ticket (see PlayTickets.kt); when that fails it asks
 * once for a new one, then tries one other version (playing.ts).
 */
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState, type ReactNode } from 'react'
import PlayerControls from '../../player/video/PlayerControls'
import { useAnimatedFullscreen } from '../../player/video/useAnimatedFullscreen'
import { useRotateFullscreen } from '../../player/video/useRotateFullscreen'
import { holdLockScreen, releaseLockScreen } from '../../player/lockScreen'
import { useWatchProgress } from '../../hooks/useWatchProgress'
import { startPlaying, stopPlaying } from '../../utils/leader'
import { moviesApi, type MovieSource } from './api'
import { useKeepHistory } from './keepHistory'
import { savePlace, savedPlace } from './resume'
import { freshAttempts, recovery, wrongLength } from './playing'

/** What is being watched */
export interface Target {
  type: string
  videoId: string
  /** The History id (ids.ts) */
  key: string
  title: string
  /** For an episode, "S1 E2 · name" */
  subtitle: string
  poster: string
  /** The title's own length in seconds, when an add-on says it */
  expected: number | null
}

export interface Job { target: Target; sourceId: string; sources: MovieSource[]; ticket: string }

export interface MoviePlayerHandle {
  /** Call inside the tap: the iPhone only starts a video then */
  play(job: Job): void
  video(): HTMLVideoElement | null
  /** The version being played, which the player may have changed by itself */
  source(): MovieSource | undefined
}

interface Props {
  profile: number
  onEnded: (target: Target) => void
  /** How far into the video it is, and its length (0 when unknown) */
  onTime?: (seconds: number, length: number) => void
  /** Drawn over the picture */
  children?: ReactNode
}

const MoviePlayer = forwardRef<MoviePlayerHandle, Props>(function MoviePlayer({ profile, onEnded, onTime, children }, ref) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const shellRef = useRef<HTMLDivElement>(null)
  const [fullscreen, setFullscreen] = useAnimatedFullscreen(shellRef)
  useRotateFullscreen(videoRef, shellRef, fullscreen, setFullscreen)
  const keep = useKeepHistory()

  const [job, setJob] = useState<Job | null>(null)
  const current = useRef<Job | null>(null)
  const [length, setLength] = useState(0)
  const [height, setHeight] = useState(0)
  const [failed, setFailed] = useState(false)
  const attempts = useRef(freshAttempts())
  const pending = useRef<number | null>(null)
  const startedAt = useRef(0)
  const last = useRef(0)

  const load = useCallback((next: Job, at?: number) => {
    const video = videoRef.current
    if (!video) return
    const sameTitle = current.current?.target.key === next.target.key
    current.current = next
    setJob(next)
    setFailed(false)
    setHeight(0)
    if (!sameTitle) setLength(0)
    pending.current = at ?? (keepRef.current ? null : savedPlace(profile, next.target.key))
    startedAt.current = pending.current ?? 0
    last.current = startedAt.current
    video.src = moviesApi.fileUrl(next.ticket)
    // A refused start leaves the controls' own Play button
    void startPlaying(video).catch(() => {})
  }, [profile])

  const keepRef = useRef(keep)
  keepRef.current = keep

  const { onTimeUpdate, saveProgress } = useWatchProgress(
    videoRef,
    keep && job ? {
      key: job.target.key,
      title: job.target.title,
      uploader: job.target.subtitle,
      thumbnailUrl: job.target.poster,
      duration: length,
      service: 'movies',
    } : null,
    { pendingPositionRef: pending, elementKey: 'movie', sourceKey: job?.ticket },
  )

  /** The place left behind, before the player shows something else or goes away */
  const keepPlace = useCallback(() => {
    const video = videoRef.current
    const now = current.current
    if (!video || !now || video.currentTime <= 0 || video.ended) return
    if (keepRef.current) saveProgress(video.currentTime)
    else savePlace(profile, now.target.key, video.currentTime, Number.isFinite(video.duration) ? video.duration : 0)
  }, [profile, saveProgress])

  useImperativeHandle(ref, () => ({
    play: next => {
      const video = videoRef.current
      // Another version of what is on goes on from the same place
      const same = current.current?.target.key === next.target.key
      if (!same) keepPlace()
      attempts.current = freshAttempts()
      load(next, same && video && !video.ended && last.current > 0 ? last.current : undefined)
    },
    video: () => videoRef.current,
    source: () => current.current?.sources.find(s => s.id === current.current?.sourceId),
  }), [load, keepPlace])

  useEffect(() => {
    const video = videoRef.current
    const onHide = () => { if (!keepRef.current && document.visibilityState === 'hidden') keepPlace() }
    document.addEventListener('visibilitychange', onHide)
    return () => {
      document.removeEventListener('visibilitychange', onHide)
      if (!keepRef.current) keepPlace()
      releaseLockScreen(video)
      if (video) stopPlaying(video, { meant: true })
    }
  }, [keepPlace])

  const switchTo = async (sourceId: string, at: number) => {
    const now = current.current
    if (!now) return
    try {
      const answer = await moviesApi.play(now.target.type, now.target.videoId, sourceId)
      // Something else was chosen meanwhile
      if (current.current !== now) return
      load({ ...now, sourceId: answer.sourceId, ticket: answer.ticket }, at)
    } catch {
      if (current.current === now) setFailed(true)
    }
  }

  const onError = () => {
    const now = current.current
    if (!now) return
    const step = recovery(attempts.current, now.sources, now.sourceId)
    if (step.action === 'give-up') { setFailed(true); return }
    if (step.action === 'renew') attempts.current.renewed = true
    else attempts.current = { renewed: true, switched: true }
    void switchTo(step.sourceId, last.current)
  }

  const handleTime = () => {
    const video = videoRef.current
    const now = current.current
    if (!video || !now) return
    // Something played: a later failure may be retried afresh
    if (video.currentTime > startedAt.current + 2) attempts.current = freshAttempts()
    if (video.currentTime > 0) last.current = video.currentTime
    onTimeUpdate()
    const second = Math.floor(video.currentTime)
    if (!keepRef.current && second > 0 && second % 5 === 0) {
      savePlace(profile, now.target.key, video.currentTime, Number.isFinite(video.duration) ? video.duration : 0)
    }
    onTime?.(video.currentTime, Number.isFinite(video.duration) ? video.duration : 0)
  }

  const others = job?.sources.filter(s => s.kind === 'direct' && s.id !== job.sourceId) ?? []
  const maybeWrong = !!job && wrongLength(job.target.expected, length)

  const shellClass = fullscreen ? 'fixed inset-0 z-[100] flex items-center justify-center bg-black' : 'relative'
  const boxClass = fullscreen ? 'relative h-full w-full bg-black' : 'aspect-video bg-black rounded-xl overflow-hidden relative'

  return (
    <div className={job ? 'space-y-2' : 'hidden'}>
      <div ref={shellRef} className={shellClass}>
        <div className={boxClass}>
          <video
            ref={videoRef}
            playsInline
            className="absolute inset-0 h-full w-full"
            onLoadedMetadata={e => {
              const video = e.currentTarget
              setHeight(video.videoHeight)
              if (pending.current === null) return
              video.currentTime = Number.isFinite(video.duration) ? Math.min(pending.current, video.duration) : pending.current
              pending.current = null
            }}
            onDurationChange={e => {
              const d = e.currentTarget.duration
              setLength(Number.isFinite(d) ? Math.floor(d) : 0)
            }}
            onPlaying={e => {
              const now = current.current
              if (now) holdLockScreen(e.currentTarget, {
                title: now.target.title, artist: now.target.subtitle, artworkUrl: now.target.poster, duration: 0, live: false,
              })
            }}
            onTimeUpdate={handleTime}
            onEnded={() => {
              const now = current.current
              if (!now) return
              if (!keepRef.current) savePlace(profile, now.target.key, 0, 0)
              onEnded(now.target)
            }}
            onError={onError}
          />
          {job && (
            <PlayerControls
              videoRef={videoRef}
              videoKey={job.ticket}
              shellRef={shellRef}
              fullscreen={fullscreen}
              onFullscreenChange={setFullscreen}
            />
          )}
          {failed && (
            <div role="alert" className="absolute inset-0 z-20 flex items-center justify-center bg-black/80 p-4 text-center text-sm text-white">
              This version can't be played here. Choose another under Versions.
            </div>
          )}
          {children}
        </div>
      </div>
      {job && maybeWrong && (
        <div role="status" className="flex flex-wrap items-center gap-3 rounded-lg bg-amber-500/10 px-3 py-2 text-sm text-amber-300">
          <span>This may not be the right film: its length doesn't match.</span>
          {others.length > 0 && (
            <button type="button" className="btn-secondary text-sm"
              onClick={() => { attempts.current = freshAttempts(); void switchTo(others[0].id, 0) }}>
              Try another version
            </button>
          )}
        </div>
      )}
      {job && height > 0 && <p className="text-xs text-neutral-500">Playing at {height}p</p>}
    </div>
  )
})

export default MoviePlayer
