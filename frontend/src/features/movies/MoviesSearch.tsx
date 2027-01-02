/** Movies & TV search: the words are in the address; nothing about them is saved */
import { useSearchParams } from 'react-router-dom'
import { useMovieSearch } from './api'
import { titlePath } from './ids'
import PosterCard, { GRID, PlaceholderCards } from './PosterCard'

export default function MoviesSearch() {
  const [params] = useSearchParams()
  const words = (params.get('q') ?? '').trim()
  const { data, isLoading, isError } = useMovieSearch(words)
  return (
    <div className="space-y-4 p-4 md:p-6">
      {!words && <p className="text-sm text-neutral-400">Type a film or show name in the search box.</p>}
      {words && isLoading && <PlaceholderCards count={14} className={GRID} />}
      {isError && <p className="text-sm text-red-400">The search didn't work. Try again in a moment.</p>}
      {data && (
        <>
          {data.incomplete && <p className="text-sm text-neutral-400">An add-on didn't answer, so something may be missing.</p>}
          {data.titles.length === 0
            ? <p className="text-sm text-neutral-400">Nothing found.</p>
            : (
              <div className={GRID}>
                {data.titles.map(title => (
                  <PosterCard key={`${title.type}:${title.id}`} to={titlePath(title.type, title.id)} name={title.name}
                    poster={title.poster} note={title.releaseInfo} />
                ))}
              </div>
            )}
        </>
      )}
    </div>
  )
}
