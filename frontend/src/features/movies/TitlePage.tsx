/** A film or a show: what it is, its versions (and episodes), and the player */
import { useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams, Link } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Play, Plus } from 'lucide-react'
import { useAuth } from '../../components/auth/AuthGate'
import { useAddToWatchlist, useHistory, useRemoveFromWatchlist, useWatchlist } from '../../hooks'
import { resumePosition } from '../../hooks/useWatchProgress'
import UpNextOverlay from '../video/watch/UpNextOverlay'
import type { UpNext } from '../video/queue/queue'
import { moviesApi, useMovieDetails, useMovieSources, useOwnAddons, type MovieDetails, type MovieEpisode, type MovieSources } from './api'
import { episodeKey, movieKey, showKey } from './ids'
import { listEntry } from './library'
import { clock, seenNote } from './progress'
import { episodeAfter, inOrder, openingEpisode } from './episodes'
import { useKeepHistory } from './keepHistory'
import { savedPlace } from './resume'
import { matchingSource, runtimeSeconds } from './playing'
import MoviePlayer, { type MoviePlayerHandle, type Target } from './MoviePlayer'
import { Poster } from './PosterCard'

const size = (bytes: number) => bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.round(bytes / 1e6)} MB`

const sourcesQuery = (type: string, videoId: string) => ({
  queryKey: ['movies', 'sources', type, videoId],
  queryFn: () => moviesApi.sources(type, videoId),
  staleTime: 5 * 60_000,
})

function targetOf(details: MovieDetails, episode: MovieEpisode | undefined): Target {
  const poster = details.poster ?? ''
  if (!episode) {
    return {
      type: details.type, videoId: details.id, key: movieKey(details.id), title: details.name,
      subtitle: details.releaseInfo ?? '', poster, expected: runtimeSeconds(details.runtime),
    }
  }
  return {
    type: details.type, videoId: episode.id, key: episodeKey(details.id, episode.season, episode.episode), title: details.name,
    subtitle: `S${episode.season} E${episode.episode}${episode.name ? ` · ${episode.name}` : ''}`, poster, expected: null,
  }
}

/** Nothing here can play it: where else it can be watched */
function CantPlay({ found, episode }: { found: MovieSources; episode?: MovieEpisode }) {
  const links = found.links ?? []
  const videos = found.videos ?? []
  return (
    <div className="space-y-2 rounded-xl bg-neutral-900 p-4">
      <p className="font-medium">{episode ? `Episode ${episode.episode} isn't available` : "This can't be played here"}</p>
      {found.incomplete && <p className="text-sm text-neutral-400">An add-on didn't answer. Try again in a moment.</p>}
      {(links.length > 0 || videos.length > 0) && <p className="text-sm text-neutral-400">It can be watched here:</p>}
      <ul className="space-y-1 text-sm">
        {links.map(link => (
          <li key={link.url}>
            <a href={link.url} target="_blank" rel="noopener noreferrer" className="text-red-400 hover:underline">{link.name}</a>
            <span className="text-neutral-500"> {link.host}</span>
          </li>
        ))}
        {videos.map(id => (
          <li key={id}><Link to={`/watch/${id}`} className="text-red-400 hover:underline">Watch on the Videos side</Link></li>
        ))}
      </ul>
    </div>
  )
}

type Next = { episode: MovieEpisode; missing: boolean }

function Title({ type, id }: { type: string; id: string }) {
  const { user } = useAuth()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const keep = useKeepHistory()
  const player = useRef<MoviePlayerHandle>(null)
  const details = useMovieDetails(type, id)
  const { data: history } = useHistory()
  const { data: list } = useWatchlist()
  const own = useOwnAddons()
  const addToList = useAddToWatchlist()
  const removeFromList = useRemoveFromWatchlist()

  const [picked, setPicked] = useState<string | null>(null)
  const [season, setSeason] = useState<number | null>(null)
  const [next, setNext] = useState<Next | null>(null)
  /** The film or episode in the player */
  const playing = useRef<string | null>(null)
  const [started, setStarted] = useState(false)
  const asked = useRef<string | null>(null)

  const data = details.data
  const ordered = data?.type === 'series' ? inOrder(data.episodes ?? []) : []
  const at = params.get('s') && params.get('e') ? { season: Number(params.get('s')), episode: Number(params.get('e')) } : undefined
  const episode = data?.type === 'series' ? openingEpisode(ordered, data.id, history, at) : undefined
  const target = data && (data.type !== 'series' || episode) ? targetOf(data, episode) : null

  // Asked at once, so Play starts without that wait
  const sources = useMovieSources(type, target?.videoId)
  const versions = (sources.data?.sources ?? []).filter(s => s.kind === 'direct')
  const chosen = versions.find(s => s.id === picked) ?? versions.find(s => !s.other) ?? versions[0]

  // The ticket too: Play has to start the video inside the tap
  const ticket = useQuery({
    queryKey: ['movies', 'ticket', type, target?.videoId, chosen?.id],
    queryFn: () => moviesApi.play(type, target!.videoId, chosen!.id),
    enabled: !!target && !!chosen,
    staleTime: 60 * 60_000,
    gcTime: 0,
    refetchOnWindowFocus: false,
  })

  if (details.isLoading) return <p className="p-6 text-neutral-400">Loading…</p>
  if (!data) return <p className="p-6 text-red-400">Couldn't load this title. Try again in a moment.</p>

  const entry = target ? history?.find(h => h.videoId === target.key) : undefined
  const place = keep
    ? resumePosition(entry, entry?.duration)
    : target ? savedPlace(user.id, target.key) : null
  const playLabel = place === null ? 'Play' : episode ? `Resume episode ${episode.episode}` : `Resume at ${clock(place)}`
  const saved = listEntry(list, { type: data.type === 'series' ? 'series' : 'movie', id: data.id })

  const select = (e: MovieEpisode) => {
    setPicked(null)
    setNext(null)
    navigate(`?s=${e.season}&e=${e.episode}`, { replace: true })
  }

  const play = () => {
    if (!target || !chosen || !ticket.data) return
    setNext(null)
    playing.current = target.videoId
    setStarted(true)
    // The address says which episode, or the page would follow History to the next one near the end
    if (episode) navigate(`?s=${episode.season}&e=${episode.episode}`, { replace: true })
    player.current?.play({ target, sourceId: ticket.data.sourceId, sources: versions, ticket: ticket.data.ticket })
  }

  /** The next episode, on the same player; not from a tap, which the element no longer needs */
  const playEpisode = async (e: MovieEpisode) => {
    const before = player.current?.source()
    select(e)
    try {
      const found = await queryClient.fetchQuery(sourcesQuery(type, e.id))
      const source = matchingSource(found.sources ?? [], before)
      if (!source) { setNext({ episode: e, missing: true }); return }
      const answer = await moviesApi.play(type, e.id, source.id)
      setPicked(answer.sourceId)
      playing.current = e.id
      player.current?.play({
        target: targetOf(data, e), sourceId: answer.sourceId, ticket: answer.ticket,
        sources: (found.sources ?? []).filter(s => s.kind === 'direct'),
      })
    } catch { /* the episode's own page says what is wrong */ }
  }

  const following = (videoId: string) => {
    const now = ordered.find(e => e.id === videoId)
    return now ? episodeAfter(ordered, now) : undefined
  }

  /** Near the end, the next episode's versions are asked for ahead */
  const onTime = (seconds: number, length: number) => {
    if (!length || length - seconds > 120 || !playing.current) return
    const after = following(playing.current)
    if (!after || asked.current === after.id) return
    asked.current = after.id
    void queryClient.prefetchQuery(sourcesQuery(type, after.id))
  }

  const onEnded = async (ended: Target) => {
    const after = following(ended.videoId)
    if (!after) return
    let missing = false
    try {
      const found = await queryClient.fetchQuery(sourcesQuery(type, after.id))
      missing = !(found.sources ?? []).some(s => s.kind === 'direct')
    } catch { /* the countdown tries again */ }
    setNext({ episode: after, missing })
  }

  const skipped = next?.missing ? following(next.episode.id) : undefined
  const seasons = [...new Set(ordered.map(e => e.season))]
  const shownSeason = season ?? episode?.season ?? seasons[0]
  const facts = [data.releaseInfo, data.runtime, data.rating && `★ ${data.rating}`, data.genres?.join(', ')].filter(Boolean)

  return (
    <div className="mx-auto max-w-5xl space-y-5 p-4 md:p-6">
      {!started && data.background && (
        <img src={data.background} alt="" referrerPolicy="no-referrer" onError={e => { e.currentTarget.style.display = 'none' }}
          className="-mx-4 -mt-4 h-52 w-[calc(100%+2rem)] max-w-none object-cover md:mx-0 md:mt-0 md:h-72 md:w-full md:rounded-xl" />
      )}
      <MoviePlayer ref={player} profile={user.id} onEnded={onEnded} onTime={onTime}>
        {next && !next.missing && (
          <UpNextOverlay
            next={{ video: { title: `Episode ${next.episode.episode}`, uploader: next.episode.name ?? '', thumbnailUrl: '' }, fromQueue: false } as UpNext}
            onPlay={() => { setNext(null); void playEpisode(next.episode) }}
            onCancel={() => setNext(null)}
            waitWhileHidden={() => /iPad|iPhone|iPod/.test(navigator.userAgent)}
          />
        )}
        {next?.missing && (
          <div role="dialog" aria-label="Episode not available"
            className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-3 bg-black/80 p-4 text-center text-white">
            <p className="font-semibold">Episode {next.episode.episode} isn't available</p>
            <div className="flex gap-2">
              <button type="button" className="rounded-full bg-white/15 px-4 py-2 text-sm" onClick={() => setNext(null)}>Close</button>
              {skipped && (
                <button type="button" className="rounded-full bg-white px-4 py-2 text-sm font-semibold text-black"
                  onClick={() => { setNext(null); void playEpisode(skipped) }}>
                  Play episode {skipped.episode}
                </button>
              )}
            </div>
          </div>
        )}
      </MoviePlayer>

      <div className="flex gap-4">
        <Poster url={data.poster} name={data.name} className="w-24 shrink-0 self-start sm:w-40" />
        <div className="min-w-0 flex-1 space-y-2">
          <h1 className="text-xl font-bold [overflow-wrap:anywhere] sm:text-2xl">{data.name}</h1>
          {facts.length > 0 && <p className="text-sm text-neutral-400">{facts.join(' · ')}</p>}
          {episode && <p className="text-sm font-medium">{target?.subtitle}</p>}
          {sources.isLoading && <p className="text-sm text-neutral-400">Looking for versions…</p>}
          {sources.isError && <p className="text-sm text-red-400">Couldn't look for versions. Try again in a moment.</p>}
          {ticket.isError && <p className="text-sm text-red-400">That version couldn't be opened. Choose another.</p>}
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {chosen && (
          <button type="button" onClick={play} disabled={!ticket.data}
            className="btn-primary flex w-full items-center justify-center gap-1.5 sm:w-auto">
            <Play size={16} fill="currentColor" /> {playLabel}
          </button>
        )}
        <button type="button" className="btn-secondary flex items-center gap-1.5"
          onClick={() => saved
            ? removeFromList.mutate(saved.id)
            : addToList.mutate({
              videoId: data.type === 'series' ? showKey(data.id) : movieKey(data.id),
              title: data.name, uploader: data.releaseInfo ?? '', thumbnailUrl: data.poster ?? '',
              duration: 0, service: 'movies', url: '',
            })}>
          {saved ? <><Check size={16} /> In My list</> : <><Plus size={16} /> My list</>}
        </button>
      </div>

      {sources.data && versions.length === 0 && <CantPlay found={sources.data} episode={episode} />}

      {versions.length > 1 && (
        <details className="rounded-xl bg-neutral-900 p-4">
          <summary className="cursor-pointer text-sm font-medium">Versions <span className="text-neutral-500">Best one picked for you</span></summary>
          <ul className="mt-2 space-y-1">
            {versions.map(source => (
              <li key={source.id}>
                <button type="button" aria-pressed={source.id === chosen?.id} onClick={() => setPicked(source.id)}
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm hover:bg-neutral-800">
                  <Check size={14} className={source.id === chosen?.id ? 'shrink-0' : 'invisible shrink-0'} />
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{source.label}</span>
                  <span className="shrink-0 text-xs text-neutral-500">
                    {[own.has(source.addon ?? -1) ? 'Yours' : '', source.size ? size(source.size) : '', source.other ? 'may be something else' : ''].filter(Boolean).join(' · ')}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}

      {data.description && <p className="text-sm text-neutral-300">{data.description}</p>}
      {!!data.director?.length && <p className="text-sm text-neutral-500">Directed by {data.director.join(', ')}</p>}
      {!!data.cast?.length && <p className="text-sm text-neutral-500">With {data.cast.join(', ')}</p>}
      {data.free && (
        <p className="text-sm text-neutral-500">
          {data.free.why} <a href={data.free.link} target="_blank" rel="noopener noreferrer" className="text-red-400 hover:underline">Source</a>
        </p>
      )}

      {ordered.length > 0 && (
        <section className="space-y-2">
          <div className="flex items-center gap-3">
            <h2 className="text-lg font-semibold">Episodes</h2>
            {seasons.length > 1 && (
              <select aria-label="Season" value={shownSeason} onChange={e => setSeason(Number(e.target.value))}
                className="rounded-lg bg-neutral-800 px-2 py-1 text-sm">
                {seasons.map(s => <option key={s} value={s}>{s === 0 ? 'Specials' : `Season ${s}`}</option>)}
              </select>
            )}
          </div>
          <ul className="space-y-1">
            {ordered.filter(e => e.season === shownSeason).map(e => (
              <li key={e.id}>
                <button type="button" onClick={() => select(e)} aria-current={e.id === episode?.id || undefined}
                  className={`flex w-full gap-3 rounded-lg p-2 text-left hover:bg-neutral-800 ${e.id === episode?.id ? 'bg-neutral-800' : ''}`}>
                  <span className="w-6 shrink-0 text-right text-neutral-500">{e.episode}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium [overflow-wrap:anywhere]">{e.name || `Episode ${e.episode}`}</span>
                    {e.overview && <span className="line-clamp-2 text-xs text-neutral-400">{e.overview}</span>}
                  </span>
                  <span className="shrink-0 self-center text-xs text-neutral-500">
                    {seenNote(history?.find(h => h.videoId === episodeKey(data.id, e.season, e.episode)))}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

export default function TitlePage() {
  const { type = '', id = '' } = useParams()
  // A new title is a new page: nothing of the last one's player stays
  return <Title key={`${type}:${id}`} type={type} id={id} />
}
