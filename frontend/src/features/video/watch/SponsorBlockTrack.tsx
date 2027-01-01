/**
 * SponsorBlockTrack.tsx
 *
 * Handles SponsorBlock skipping for the watch page (the segments themselves
 * are drawn on the progress bar by PlayerControls):
 *  - a "Skipping sponsor in 3…" notice with a "Don't skip" button shortly
 *    before a segment, and a "Skipped sponsor · Undo" notice right after.
 *
 * This component listens to the <video> element directly, so the 4×/second
 * time updates only re-render this small component, not the whole page.
 */

import { useEffect, useRef, useState, type RefObject } from 'react'
import { SkipForward, Undo2, X } from 'lucide-react'
import type { SponsorSegment } from '../../../api/sponsorblock'
import type { SponsorCategory } from '../../../store/useAppStore'
import { viewerSeek } from '../../../utils/viewerIntent'

/** The colours SponsorBlock itself uses, so they're familiar */
export const SPONSOR_COLORS: Record<SponsorCategory, string> = {
  sponsor:        '#00d400',
  selfpromo:      '#ffff00',
  interaction:    '#cc00ff',
  intro:          '#00ffff',
  outro:          '#0202ed',
  preview:        '#008fd6',
  music_offtopic: '#ff9900',
  filler:         '#7300ff',
}

const SHORT_NAMES: Record<SponsorCategory, string> = {
  sponsor:        'sponsor',
  selfpromo:      'self-promotion',
  interaction:    'interaction reminder',
  intro:          'intro',
  outro:          'outro',
  preview:        'preview',
  music_offtopic: 'non-music section',
  filler:         'filler',
}

/** The segments as PlayerControls draws them on the progress bar */
export const sponsorMarks = (segments: SponsorSegment[]) => segments.map(s => (
  { id: s.UUID, label: s.category, startTime: s.startTime, endTime: s.endTime, color: SPONSOR_COLORS[s.category] }
))

/** How long before a segment the "Skipping in…" notice appears */
const WARN_SECONDS = 3
/** How long the "Skipped" notice stays up */
const SKIPPED_NOTICE_MS = 5000

interface Props {
  videoRef: RefObject<HTMLMediaElement>
  /** Changes whenever the <video> element is recreated, so listeners re-attach */
  videoKey: string
  segments: SponsorSegment[]
  onSkip?: (segment: SponsorSegment) => void
}

export default function SponsorBlockTrack({ videoRef, videoKey, segments, onSkip }: Props) {
  const [time, setTime] = useState(0)
  const [upcoming, setUpcoming] = useState<SponsorSegment | null>(null)
  const [justSkipped, setJustSkipped] = useState<SponsorSegment | null>(null)
  const ignored = useRef<Set<string>>(new Set()) // segments the user chose to watch
  const skippedTimer = useRef<number>()
  const onSkipRef = useRef(onSkip)
  onSkipRef.current = onSkip

  // New video → forget per-video choices
  useEffect(() => {
    ignored.current = new Set()
    setUpcoming(null)
    setJustSkipped(null)
  }, [segments])

  useEffect(() => {
    const video = videoRef.current
    if (!video) return

    const update = () => {
      const t = video.currentTime
      setTime(t)

      const active = segments.filter(s => !ignored.current.has(s.UUID))

      // Inside a segment → skip it (0.5s margin so we don't loop at the edge)
      const inside = active.find(s => t >= s.startTime && t < s.endTime - 0.5)
      if (inside) {
        viewerSeek(video, inside.endTime)
        setUpcoming(null)
        setJustSkipped(inside)
        onSkipRef.current?.(inside)
        window.clearTimeout(skippedTimer.current)
        skippedTimer.current = window.setTimeout(() => setJustSkipped(null), SKIPPED_NOTICE_MS)
        return
      }

      // About to enter one → warn (only while playing forward normally)
      const next = video.paused
        ? undefined
        : active.find(s => s.startTime - t > 0 && s.startTime - t <= WARN_SECONDS)
      setUpcoming(next ?? null)
    }

    video.addEventListener('timeupdate', update)
    video.addEventListener('loadedmetadata', update)
    video.addEventListener('seeked', update)
    video.addEventListener('pause', update)
    update()
    return () => {
      video.removeEventListener('timeupdate', update)
      video.removeEventListener('loadedmetadata', update)
      video.removeEventListener('seeked', update)
      video.removeEventListener('pause', update)
    }
  }, [videoRef, videoKey, segments])

  useEffect(() => () => window.clearTimeout(skippedTimer.current), [])

  if (!segments.length) return null

  const dontSkip = (seg: SponsorSegment) => {
    ignored.current.add(seg.UUID)
    setUpcoming(null)
  }

  const undo = (seg: SponsorSegment) => {
    ignored.current.add(seg.UUID)
    setJustSkipped(null)
    const video = videoRef.current
    if (video) viewerSeek(video, seg.startTime)
  }

  const notice = upcoming ?? justSkipped

  return (
    <>
      {/* Notice over the bottom-right of the player, above the native controls */}
      {notice && (
        <div
          role="status"
          className="sb-notice absolute right-3 bottom-24 z-10 flex items-center gap-2 rounded-lg
                     bg-black/85 px-3 py-1.5 text-xs text-white"
        >
          <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ background: SPONSOR_COLORS[notice.category] }} />
          {upcoming ? (
            <>
              <span>
                Skipping {SHORT_NAMES[upcoming.category]} in {Math.max(1, Math.ceil(upcoming.startTime - time))}…
              </span>
              <button
                onClick={() => dontSkip(upcoming)}
                className="ml-1 inline-flex items-center gap-1 rounded px-2 py-1 bg-white/15 hover:bg-white/25"
              >
                <X size={12} /> Don't skip
              </button>
            </>
          ) : justSkipped && (
            <>
              <SkipForward size={12} />
              <span>Skipped {SHORT_NAMES[justSkipped.category]}</span>
              <button
                onClick={() => undo(justSkipped)}
                className="ml-1 inline-flex items-center gap-1 rounded px-2 py-1 bg-white/15 hover:bg-white/25"
              >
                <Undo2 size={12} /> Undo
              </button>
            </>
          )}
        </div>
      )}

    </>
  )
}
