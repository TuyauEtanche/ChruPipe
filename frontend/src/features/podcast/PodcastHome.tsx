/**
 * Podcasts on Music Home: the episodes you started, the new ones of the shows
 * you follow, and those shows. A section with nothing in it isn't shown.
 */
import { Link, useNavigate } from 'react-router-dom'
import { CANT_REACH_MESSAGE, apiErrorMessage, isUnreachable } from '../../api/client'
import { ErrorMessage, LoadingSpinner } from '../../components/common'
import { Card, Shelf } from '../../music/HomeParts'
import { useYourLibrary } from '../../music/useYourLibrary'
import { EpisodeCompactRow } from './EpisodeCompactRow'
import { episodeProgress } from './episodeProgress'
import { continueIds, freshEpisodes, inProgress } from './homeEpisodes'
import { podcastShowPath } from './podcast'
import { useEpisodesById, useNewEpisodes, usePodcastSubscriptions } from './podcastData'
import { isNewEpisode, publishedLabel } from './podcastEpisodes'
import { savedEpisodeState } from './PodcastParts'
import type { PodcastFollowedEpisode, PodcastSubscription } from './types'
import { useEpisodeActions } from './useEpisodeActions'
import { useProgressVersion } from './useProgressVersion'

const SHOWS = { filter: 'podcasts', sort: 'recents' } as const

/** The most rows of each section on the Podcasts chip */
const MAX_ROWS = 10

/** A titled list of episodes; rows of shows that aren't followed (any more) are left out */
function EpisodeSection({ title, testId, entries, subs }: {
  title: string; testId: string; entries: PodcastFollowedEpisode[]; subs: PodcastSubscription[]
}) {
  const actions = useEpisodeActions()
  const navigate = useNavigate()
  const rows = entries.flatMap(({ showId, episode }) => {
    const sub = subs.find(s => s.showId === showId)
    return sub ? [{ sub, episode }] : []
  })
  if (rows.length === 0) return null
  return (
    <section data-testid={testId}>
      <h2 className="mb-2 text-xl font-bold">{title}</h2>
      <div className="space-y-1">
        {rows.map(({ sub, episode: e }) => (
          <EpisodeCompactRow key={e.videoId} episode={e} showTitle={sub.show.title} cover={sub.show.thumbnailUrl}
            state={savedEpisodeState(e)} current={e.videoId === actions.currentId} playing={actions.playing}
            isNew={isNewEpisode(e, sub.subscribedAt, episodeProgress.get(e.videoId), Date.now())}
            dateText={publishedLabel(e.publishedAt, e.publishedPrecision, new Date())}
            download={actions.downloadOf(e)} canDownload={actions.canDownload}
            onPlay={() => actions.play(e, sub.show)}
            onWatch={() => actions.watch(e)}
            onDownload={() => actions.download(e, sub.show)}
            onRemoveDownload={() => actions.removeDownload(e)}
            onMarkPlayed={() => actions.markPlayed(e)}
            onMarkUnplayed={() => actions.markUnplayed(e)}
            onGoToShow={() => navigate(podcastShowPath(sub.showId))} />
        ))}
      </div>
    </section>
  )
}

export function NewEpisodes({ max }: { max: number }) {
  const { data: subs } = usePodcastSubscriptions()
  const { data } = useNewEpisodes(!!subs && subs.length > 0)
  useProgressVersion()
  if (!subs || !data) return null
  const entries = freshEpisodes(data, subs, id => episodeProgress.get(id), Date.now()).slice(0, max)
  return <EpisodeSection title="New episodes" testId="home-new-episodes" entries={entries} subs={subs} />
}

function ContinueListening({ subs }: { subs: PodcastSubscription[] }) {
  useProgressVersion()
  const ids = continueIds(episodeProgress.all())
  const { data } = useEpisodesById(ids)
  // Checked again while drawing: one just finished goes away at once
  const entries = ids.flatMap(id => {
    const found = data?.find(x => x.episode.videoId === id)
    return found && inProgress(episodeProgress.get(id)) ? [found] : []
  }).slice(0, MAX_ROWS)
  return <EpisodeSection title="Continue listening" testId="home-continue" entries={entries} subs={subs} />
}

function YourShows({ subs }: { subs: PodcastSubscription[] }) {
  const { items } = useYourLibrary('', SHOWS)
  return (
    <Shelf title="Your shows" testId="shelf-shows">
      {items.map(item => (
        <Card key={item.key} title={item.title} cover={item.covers[0] ?? ''} to={item.to}
          subtitle={subs.find(s => podcastShowPath(s.showId) === item.to)?.show.publisher ?? ''} />
      ))}
    </Shelf>
  )
}

export function PodcastHome() {
  const { data: subs, error, refetch } = usePodcastSubscriptions()
  if (!subs) {
    if (!error) return <LoadingSpinner />
    if (!isUnreachable(error)) {
      return <ErrorMessage message={apiErrorMessage(error, "Couldn't load your shows.")} onRetry={() => { void refetch() }} />
    }
    return <CantReach onRetry={() => { void refetch() }} />
  }
  if (subs.length === 0) return <NoShows />
  return (
    <>
      <ContinueListening subs={subs} />
      <NewEpisodes max={MAX_ROWS} />
      <YourShows subs={subs} />
    </>
  )
}

export function CantReach({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3 py-8 text-center">
      <p className="text-sm text-neutral-200">{CANT_REACH_MESSAGE}</p>
      <button type="button" onClick={onRetry} className="min-h-11 rounded-full bg-neutral-800 px-5 py-2 text-sm font-semibold hover:bg-neutral-700">Try again</button>
      <Link to="/offline" className="inline-flex min-h-11 items-center text-sm underline">On this device</Link>
    </div>
  )
}

export function NoShows() {
  return (
    <div className="flex flex-col items-center gap-3 py-8 text-center">
      <p className="text-sm text-neutral-300">Find a podcast and tap Follow. Its new episodes will show up here.</p>
      <Link to="/music/search?type=podcasts" className="inline-flex min-h-11 items-center rounded-full bg-neutral-800 px-5 text-sm font-semibold hover:bg-neutral-700">
        Find podcasts
      </Link>
    </div>
  )
}
