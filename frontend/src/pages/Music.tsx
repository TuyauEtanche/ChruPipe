/**
 * ChruPipe Music's Home tab: chips (All, Music, Podcasts), quick tiles for
 * what you opened lately, then shelves: recently played, new podcast episodes,
 * radios from artists you play, your playlists and albums, your artists, and
 * new from artists you follow. The Podcasts chip has its own content
 * (features/podcast/PodcastHome). Search has its own tab (/music/search).
 */
import { Link, Navigate, useLocation } from 'react-router-dom'
import { useQueries } from '@tanstack/react-query'
import { Radio } from 'lucide-react'
import { musicApi } from '../api/client'
import { chipClass } from '../components/ui/chip'
import { NewEpisodes, PodcastHome } from '../features/podcast/PodcastHome'
import { Card, QuickTile, Shelf } from '../music/HomeParts'
import { collectionPath } from '../music/CollectionGrid'
import { useFollowed } from '../music/library'
import { playFrom } from '../music/playFrom'
import { playTracks, startRadio } from '../player/player'
import { useMusicStore } from '../player/useMusicStore'
import { useYourLibrary } from '../music/useYourLibrary'
import { legacySearchPath } from '../music/tabs'
import {
  HOME_CHIPS, artistsToCheck, fromYourArtists, homeShow, quickTiles, radioSeeds, radioTitle, recentSongs,
} from '../music/home'

const EVERYTHING = { filter: 'all', sort: 'recents' } as const

export default function Music() {
  const { search } = useLocation()
  const moved = legacySearchPath(search)
  if (moved) return <Navigate to={moved} replace />
  return <MusicHome />
}

function MusicHome() {
  const show = homeShow(useLocation().search)
  return (
    <div className="mx-auto max-w-6xl space-y-8 px-4 pb-8 pt-3 md:p-6">
      <div>
        <h1 className="sr-only">Music home</h1>
        <nav aria-label="Show on Home" className="-mx-4 flex gap-2 overflow-x-auto px-4 md:mx-0 md:px-0">
          {HOME_CHIPS.map(c => (
            <Link key={c.id} to={c.to} replace aria-current={c.id === show ? 'page' : undefined} className={chipClass(c.id === show)}>
              {c.label}
            </Link>
          ))}
        </nav>
      </div>
      {show === 'podcasts' ? <PodcastHome /> : <MusicShelves withPodcasts={show === 'all'} />}
    </div>
  )
}

function MusicShelves({ withPodcasts }: { withPodcasts: boolean }) {
  const recent = useMusicStore(s => s.recent)
  const { items } = useYourLibrary('', EVERYTHING)
  const { data: followed } = useFollowed()
  const tiles = quickTiles(withPodcasts ? items : items.filter(i => i.kind !== 'podcast'))
  const songs = recentSongs(recent)
  const radios = radioSeeds(recent)
  const lists = items.filter(i => i.kind === 'playlist' || i.kind === 'album')
  const artists = items.filter(i => i.kind === 'artist')

  // New from artists you follow: their pages (kept an hour)
  const pages = useQueries({
    queries: artistsToCheck(followed ?? []).map(a => ({
      queryKey: ['music-artist', a.channelId],
      queryFn: () => musicApi.artist(a.channelId),
      staleTime: 60 * 60_000,
    })),
  })
  const releases = fromYourArtists(pages.flatMap(p => (p.data ? [p.data] : [])))

  return (
    <>
      <div className="!mt-4 grid grid-cols-2 gap-2 md:grid-cols-4" data-testid="quick-tiles">
        {tiles.map(item => <QuickTile key={item.key} item={item} />)}
      </div>

      {songs.length > 0 && (
        <Shelf title="Recently played" testId="shelf-recent">
          {songs.map((t, i) => (
            <Card key={t.id} title={t.title} subtitle={t.artist} cover={t.thumbnailUrl}
              label={`Play ${t.title}`} onClick={() => playTracks(songs, i, { title: 'Recently played' })} />
          ))}
        </Shelf>
      )}

      {withPodcasts && <NewEpisodes max={3} />}

      {radios.length > 0 && (
        <Shelf title="Radio for you" testId="shelf-radio">
          {radios.map(t => (
            <Card key={t.id} title={radioTitle(t)} subtitle={`With ${t.artist.replace(/\s+-\s+Topic$/i, '')} and similar artists`}
              cover={t.thumbnailUrl} label={`Start ${radioTitle(t)}`} onClick={() => startRadio(t)}
              badge={<span className="absolute left-2 top-2 flex items-center gap-1 rounded-full bg-black/70 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white">
                <Radio size={11} /> Radio
              </span>} />
          ))}
        </Shelf>
      )}

      {lists.length > 0 && (
        <Shelf title="Your playlists and albums" testId="shelf-lists">
          {lists.map(item => (
            <Card key={item.key} title={item.title} subtitle={item.subtitle} cover={item.covers[0] ?? ''} to={item.to}
              play={{ label: `Play ${item.title}`, run: () => playFrom(item.to) }} />
          ))}
        </Shelf>
      )}

      {artists.length > 0 && (
        <Shelf title="Your artists" testId="shelf-artists">
          {artists.map(item => (
            <Card key={item.key} round title={item.title} subtitle="Artist" cover={item.covers[0] ?? ''} to={item.to}
              play={{ label: `Play ${item.title}`, run: () => playFrom(item.to) }} />
          ))}
        </Shelf>
      )}

      {releases.length > 0 && (
        <Shelf title="From artists you follow" testId="shelf-releases">
          {releases.map(c => (
            <Card key={c.url} title={c.title} subtitle={`${c.kind === 'album' ? 'Album' : 'Playlist'}${c.subtitle ? ` · ${c.subtitle}` : ''}`}
              cover={c.thumbnailUrl} to={collectionPath(c)}
              play={{ label: `Play ${c.title}`, run: () => playFrom(collectionPath(c)) }} />
          ))}
        </Shelf>
      )}

      {songs.length === 0 && (
        <p className="text-sm text-neutral-400">
          Search for a song, album or artist to start listening. Music keeps playing while you browse the rest of StaveCast,
          and on the lock screen.{' '}
          {followed && followed.length === 0 && <>Follow artists to see their albums here.</>}
        </p>
      )}
    </>
  )
}
