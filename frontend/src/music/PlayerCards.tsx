/**
 * The cards under the phone's player. A card with nothing to say is not there: no spinner, no error. They have their
 * own store selectors, so the position (which changes several times a second) does not redraw them.
 */
import { memo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import clsx from 'clsx'
import type { Chapter, MusicTrack } from '../types'
import { ArtistCard, NextInQueueCard } from './desktop/SidePanel'
import { seek, setNowPlayingOpen } from './player'
import { chapterIndex, chapterQuery, chapterVideo, chapterWindow, CHAPTERS_SHORT, episodeQuery, lookupReady } from './cardData'
import { ownerPath } from '../features/podcast/podcast'
import { episodeSummary } from '../features/podcast/podcastEpisodes'
import { formatTrackTime } from './queue'
import { useMusicStore } from './useMusicStore'

const CARD = 'rounded-2xl bg-white/10 p-4'
const MORE = 'min-h-11 text-sm font-semibold text-neutral-300 hover:text-primary'

export function ChapterRows({ chapters, current, all, onSeek, onToggle }: {
  chapters: Chapter[]; current: number; all: boolean; onSeek: (seconds: number) => void; onToggle: () => void
}) {
  const { from, to } = chapterWindow(chapters.length, current, all)
  return (
    <section className={CARD}>
      <div className="mb-1 flex items-center justify-between gap-2">
        <h3 className="font-bold">Chapters</h3>
        {current >= 0 && <span className="text-xs tabular-nums text-neutral-400">{current + 1} of {chapters.length}</span>}
      </div>
      {chapters.slice(from, to).map((chapter, i) => (
        <button key={chapter.start} type="button" onClick={() => onSeek(chapter.start)} aria-current={from + i === current || undefined}
          className={clsx('flex min-h-11 w-full items-center gap-3 rounded-lg px-1 text-left text-sm hover:bg-white/10', from + i === current && 'font-semibold text-red-400')}>
          <span className="w-14 shrink-0 text-xs tabular-nums text-neutral-400">{formatTrackTime(chapter.start)}</span>
          <span className="min-w-0 flex-1 truncate">{chapter.title}</span>
        </button>
      ))}
      {chapters.length > CHAPTERS_SHORT + 1 && (
        <button type="button" onClick={onToggle} aria-expanded={all} className={MORE}>
          {all ? 'Show fewer' : `Show all ${chapters.length} chapters`}
        </button>
      )}
    </section>
  )
}

function ChaptersCard({ track }: { track: MusicTrack }) {
  const loading = useMusicStore(s => s.loading)
  const [ready, setReady] = useState(false)
  if (lookupReady(ready, loading) !== ready) setReady(true)
  // Keyed by the video even before the lookup is allowed, so chapters already known show at once
  const videoId = chapterVideo(track, false)
  const { data: chapters } = useQuery({ ...chapterQuery(videoId ?? ''), enabled: ready && videoId !== null })
  const current = useMusicStore(s => (chapters ? chapterIndex(chapters, s.position) : -1))
  const [all, setAll] = useState(false)
  if (!chapters || chapters.length < 2) return null
  return <ChapterRows chapters={chapters} current={current} all={all} onSeek={seek} onToggle={() => setAll(v => !v)} />
}

function AboutEpisodeCard({ track }: { track: MusicTrack }) {
  const { data } = useQuery(episodeQuery(track.id))
  const [expanded, setExpanded] = useState(false)
  const navigate = useNavigate()
  const { summary, full } = episodeSummary(data?.description, data?.feedDescription)
  if (!summary) return null
  return (
    <section className={CARD}>
      <h3 className="mb-2 font-bold">About this episode</h3>
      <p className="whitespace-pre-line text-sm text-neutral-300 [overflow-wrap:anywhere]">{expanded ? full : summary}</p>
      {full.length > summary.length && (
        <button type="button" onClick={() => setExpanded(v => !v)} aria-expanded={expanded} className={MORE}>
          {expanded ? 'Show less' : 'Show more'}
        </button>
      )}
      {track.showId != null && (
        <button type="button" onClick={() => { setNowPlayingOpen(false); navigate(ownerPath(track)) }}
          className="mt-2 flex min-h-11 max-w-full items-center rounded-full border border-neutral-500 px-4 text-sm font-semibold hover:border-white">
          <span className="truncate">Go to {track.artist}</span>
        </button>
      )}
    </section>
  )
}

const close = () => setNowPlayingOpen(false)

function PlayerCards({ track, onOpenQueue }: { track: MusicTrack; onOpenQueue: () => void }) {
  const hasNext = useMusicStore(s => s.queue.length > s.index + 1)
  return (
    <>
      {track.kind === 'podcast'
        ? <><ChaptersCard track={track} /><AboutEpisodeCard track={track} /></>
        : track.artist && <ArtistCard className="rounded-2xl bg-white/10" onNavigate={close} />}
      {hasNext && <NextInQueueCard className="rounded-2xl bg-white/10" onOpenQueue={onOpenQueue} touch />}
    </>
  )
}

export default memo(PlayerCards)
