/** Movies & TV search: the words are in the address; nothing about them is saved */
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Search as SearchIcon, X } from 'lucide-react'
import { useMovieSearch } from './api'
import { titlePath } from './ids'
import PosterCard, { GRID, PlaceholderCards } from './PosterCard'

export default function MoviesSearch() {
  const [params, setParams] = useSearchParams()
  const asked = params.get('q') ?? ''
  const words = asked.trim()
  const [typed, setTyped] = useState(asked)
  // Back, Forward or the top bar changed the address
  useEffect(() => { setTyped(asked) }, [asked])
  // Every add-on is asked, so not at each letter
  useEffect(() => {
    if (typed === asked) return
    const timer = setTimeout(() => setParams(typed ? { q: typed } : {}, { replace: true }), 500)
    return () => clearTimeout(timer)
  }, [typed])
  const { data, isLoading, isError } = useMovieSearch(words)
  return (
    <div className="space-y-4 p-4 md:p-6">
      <form role="search" className="relative max-w-xl md:hidden"
        onSubmit={e => {
          e.preventDefault()
          setParams(typed ? { q: typed } : {}, { replace: true })
          ;(document.activeElement as HTMLElement | null)?.blur()
        }}>
        <SearchIcon size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-neutral-500" />
        <input type="text" inputMode="search" enterKeyHint="search" autoComplete="off" value={typed}
          onChange={e => setTyped(e.target.value)} placeholder="Search films and shows" aria-label="Search films and shows"
          className="w-full rounded-full bg-neutral-800 py-2.5 pl-10 pr-10 text-base text-primary placeholder:text-neutral-500 outline-none focus:ring-2 focus:ring-red-600" />
        {typed && (
          <button type="button" aria-label="Clear search" onClick={() => { setTyped(''); setParams({}, { replace: true }) }}
            className="absolute right-1 top-1/2 -translate-y-1/2 rounded-full p-2.5 text-neutral-400 hover:text-primary">
            <X size={16} />
          </button>
        )}
      </form>
      {!words && <p className="text-sm text-neutral-400">Type a film or show name.</p>}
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
