/**
 * Computers, ChruPipe Music: the panel on the right while music is loaded.
 * "Now playing": the cover, the song, its artist (with Follow) and what's
 * next. "Queue": what's playing, up next, and recently played.
 */
import { Link } from 'react-router-dom'
import { Heart, X } from 'lucide-react'
import clsx from 'clsx'
import { thumbnailUrl } from '../../utils/playback'
import { jumpTo, playTracks, removeFromQueue, showPanel } from '../player'
import { selectCurrentTrack, useMusicStore } from '../useMusicStore'
import { artistIdOf, artistPath, isFollowing, useFollowed, useIsLiked, useToggleFollow, useToggleLike } from '../library'
import { ownerPath } from '../../features/podcast/podcast'
import TrackRow from '../TrackRow'
import { PublisherBadge } from '../../features/podcast/PodcastParts'
import { isPublisherAudio } from '../playbackKind'

export default function SidePanel() {
  const track = useMusicStore(selectCurrentTrack)
  const panel = useMusicStore(s => s.panel)
  if (!track || panel === 'hidden') return null
  return (
    <aside aria-label={panel === 'queue' ? 'Queue' : 'Now playing'}
      className="hidden w-80 shrink-0 flex-col overflow-hidden rounded-lg bg-neutral-900 lg:flex">
      {panel === 'queue' ? <QueueView /> : <PlayingView />}
    </aside>
  )
}

function Header({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2 px-4 pb-2 pt-4">
      {children}
      <button type="button" onClick={() => showPanel('hidden')} aria-label="Close the panel"
        className="rounded-full p-1.5 text-neutral-400 hover:bg-neutral-800 hover:text-primary">
        <X size={18} />
      </button>
    </div>
  )
}

function PlayingView() {
  const track = useMusicStore(selectCurrentTrack)!
  const liked = useIsLiked(track.id)
  const toggleLike = useToggleLike()

  return (
    <>
      <Header><h2 className="truncate font-bold">Now playing</h2></Header>
      <div className="flex-1 space-y-4 overflow-y-auto overscroll-y-contain px-4 pb-4">
        <img src={thumbnailUrl(track.thumbnailUrl)} alt="" className="aspect-square w-full rounded-lg object-cover bg-neutral-800" />
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-xl font-bold">{track.title}</p>
            <Link to={ownerPath(track)} className="block truncate text-sm text-neutral-400 hover:text-primary hover:underline">{track.artist}</Link>
            {isPublisherAudio(track) && <PublisherBadge className="mt-1" />}
          </div>
          {track.kind !== 'podcast' && <button type="button" onClick={() => toggleLike.mutate({ track, liked: !liked })}
            aria-label={liked ? 'Remove from liked songs' : 'Like'} aria-pressed={liked}
            className={clsx('shrink-0 rounded-full p-2 hover:bg-neutral-800', liked ? 'text-red-500' : 'text-neutral-400')}>
            <Heart size={20} fill={liked ? 'currentColor' : 'none'} />
          </button>}
        </div>

        {track.kind !== 'podcast' && <ArtistCard />}
        <NextInQueueCard onOpenQueue={() => showPanel('queue')} />
      </div>
    </>
  )
}

function QueueView() {
  const track = useMusicStore(selectCurrentTrack)!
  const queue = useMusicStore(s => s.queue)
  const index = useMusicStore(s => s.index)
  const recent = useMusicStore(s => s.recent)
  const upcoming = queue.slice(index + 1)

  return (
    <>
      <Header><h2 className="truncate font-bold">Queue</h2></Header>
      <div className="flex-1 overflow-y-auto overscroll-y-contain px-2 pb-4">
        <p className="px-2 pb-1 pt-1 text-sm font-bold">Now playing</p>
        <TrackRow track={track} onPlay={() => {}} />
        <p className="px-2 pb-1 pt-4 text-sm font-bold">Next up{upcoming.length ? ` · ${upcoming.length}` : ''}</p>
        {upcoming.length === 0 && <p className="px-2 py-1 text-sm text-neutral-400">Nothing queued.</p>}
        {upcoming.map((t, i) => (
          <TrackRow key={`${t.id}-${index + 1 + i}`} track={t} onPlay={() => jumpTo(index + 1 + i)}
            trailing={
              <button type="button" onClick={() => removeFromQueue(index + 1 + i)} aria-label={`Remove ${t.title} from the queue`}
                className="rounded-full p-2 text-neutral-500 hover:bg-neutral-700 hover:text-primary">
                <X size={16} />
              </button>
            } />
        ))}
        {recent.length > 0 && (
          <>
            <p className="px-2 pb-1 pt-4 text-sm font-bold">Recently played</p>
            {recent.map((t, i) => <TrackRow key={`r${t.id}`} track={t} onPlay={() => playTracks(recent, i, { title: 'Recently played' })} />)}
          </>
        )}
      </div>
    </>
  )
}

/** The artist of the playing song, with Follow (when their page is known) */
export function ArtistCard({ className = 'rounded-lg bg-neutral-800', onNavigate }: {
  className?: string
  /** The card sits on the phone's player: closes it when the name is followed, and gives its targets a finger's height */
  onNavigate?: () => void
}) {
  const track = useMusicStore(selectCurrentTrack)
  const { data: followed } = useFollowed()
  const toggleFollow = useToggleFollow()
  if (!track) return null
  const channelId = artistIdOf(track.artistUrl)
  const following = !!channelId && isFollowing(followed ?? [], channelId, track.artist)
  return (
    <section className={`p-4 ${className}`}>
      <h3 className="mb-3 font-bold">About the artist</h3>
      <div className="flex items-center justify-between gap-2">
        <Link to={artistPath(track)} onClick={onNavigate} className={clsx('min-w-0 truncate hover:underline', onNavigate && 'py-3')}>{track.artist}</Link>
        {channelId && (
          <button type="button" disabled={toggleFollow.isPending}
            onClick={() => toggleFollow.mutate({
              artist: { name: track.artist, url: track.artistUrl ?? '', thumbnailUrl: '' }, channelId, follow: !following,
            })}
            className={clsx('shrink-0 rounded-full border border-neutral-500 px-4 py-1 text-sm font-semibold hover:border-white disabled:opacity-50', onNavigate && 'min-h-11')}>
            {following ? 'Following' : 'Follow'}
          </button>
        )}
      </div>
    </section>
  )
}

/** The next song in the queue, and a way to the whole queue */
export function NextInQueueCard({ onOpenQueue, className = 'rounded-lg bg-neutral-800', touch = false }: { onOpenQueue: () => void; className?: string; touch?: boolean }) {
  const queue = useMusicStore(s => s.queue)
  const index = useMusicStore(s => s.index)
  const upNext = queue[index + 1]
  const episode = queue[index]?.kind === 'podcast'
  return (
    <section className={`p-4 ${className}`}>
      <div className="mb-2 flex items-center justify-between">
        <h3 className="font-bold">Next in queue</h3>
        <button type="button" onClick={onOpenQueue} className={clsx('text-xs font-semibold text-neutral-400 hover:text-primary hover:underline', touch && 'min-h-11 px-2')}>
          Open queue
        </button>
      </div>
      {upNext
        ? <div className="-mx-2"><TrackRow track={upNext} onPlay={() => jumpTo(index + 1)} /></div>
        : <p className="text-sm text-neutral-400">Nothing queued after this {episode ? 'episode' : 'song'}.</p>}
    </section>
  )
}
