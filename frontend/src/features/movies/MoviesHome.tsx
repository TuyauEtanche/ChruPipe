/** Movies & TV home: what you haven't finished, then each add-on's lists, loading on their own */
import { Link } from 'react-router-dom'
import { useHistory } from '../../hooks'
import { useMovieRow, useMovieRows, useOwnAddons, type MovieRow } from './api'
import { moviesPathOf, titlePath } from './ids'
import { seenNote } from './progress'
import { continueWatching, progressOf } from './library'
import PosterCard, { PlaceholderCards, STRIP } from './PosterCard'

function Row({ row, own }: { row: MovieRow; own: boolean }) {
  const { data, isLoading, isError, refetch } = useMovieRow(row)
  if (data && data.titles.length === 0 && !data.incomplete) return null
  return (
    <section>
      <h2 className="mb-2 text-lg font-semibold">{row.name} <span className="text-xs font-normal text-neutral-500">{row.addonName}{own && ' · Yours'}</span></h2>
      {isLoading && <PlaceholderCards />}
      {(isError || (data && data.titles.length === 0)) && (
        <p className="text-sm text-neutral-400">
          This list didn't load. <button type="button" className="text-red-400 hover:underline" onClick={() => void refetch()}>Try again</button>
        </p>
      )}
      {!!data?.titles.length && (
        <div className={STRIP}>
          {data.titles.map(title => (
            <PosterCard key={`${title.type}:${title.id}`} to={titlePath(title.type, title.id)} name={title.name}
              poster={title.poster} note={title.releaseInfo} />
          ))}
        </div>
      )}
    </section>
  )
}

export default function MoviesHome() {
  const { data: rows, isLoading, isError } = useMovieRows()
  const { data: history } = useHistory()
  const unfinished = continueWatching(history)
  const own = useOwnAddons()
  return (
    <div className="space-y-6 p-4 md:p-6">
      {unfinished.length > 0 && (
        <section>
          <h2 className="mb-2 text-lg font-semibold">Continue watching</h2>
          <div className={STRIP}>
            {unfinished.map(entry => (
              <PosterCard key={entry.videoId} to={moviesPathOf(entry.videoId)} name={entry.title}
                poster={entry.thumbnailUrl} note={[entry.uploader, seenNote(entry)].filter(Boolean).join(' · ')} progress={progressOf(entry)} />
            ))}
          </div>
        </section>
      )}
      {isLoading && <PlaceholderCards />}
      {isError && <p className="text-sm text-red-400">Couldn't load Movies &amp; TV. Try again in a moment.</p>}
      {rows?.map(row => <Row key={`${row.addon}:${row.type}:${row.list}`} row={row} own={own.has(row.addon)} />)}
      {rows && rows.length === 0 && (
        <p className="text-sm text-neutral-400">
          No add-on is switched on. <Link to="/settings/movies" className="text-red-400 hover:underline">See your add-ons</Link>
        </p>
      )}
    </div>
  )
}
