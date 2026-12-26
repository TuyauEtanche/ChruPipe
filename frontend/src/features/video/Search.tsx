/**
 * Search.tsx
 *
 * Videos search. Reads ?q= and ?service= from the URL. Computers type in the
 * top bar; phones have their box here (the Search tab), with recent searches
 * and suggestions.
 */

import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Search as SearchIcon, X } from 'lucide-react'
import { extractorApi } from '../../api/client'
import VideoGrid, { VideoGridSkeleton } from '../../components/video/VideoGrid'
import ServiceSelector from '../../components/common/ServiceSelector'
import { ErrorMessage, EmptyState } from '../../components/common'
import OtherSideSearch from '../../components/layout/OtherSideSearch'
import SearchEntries from '../../components/layout/SearchEntries'
import { useVideoSearch } from '../../components/layout/useVideoSearch'

export default function Search() {
  const [params]  = useSearchParams()
  const navigate = useNavigate()
  const query     = params.get('q') ?? ''
  const urlService = params.get('service') ?? 'youtube'
  const [service, setService] = useState(urlService)
  const search = useVideoSearch({ service, startOpen: !query, replace: true })

  // The box follows the address (Back, a link, the other side's "Same search")
  useEffect(() => {
    search.setQuery(query)
    search.setOpen(!query)
    setService(urlService)
  }, [query, urlService])

  const changeService = (next: string) => {
    setService(next)
    // With words already searched, search them again there
    if (query) navigate(`/search?q=${encodeURIComponent(query)}&service=${next}`, { replace: true })
  }

  return (
    <>
      <div className="px-4 pt-4 md:hidden">
        <form role="search" onSubmit={e => { e.preventDefault(); search.submit(search.query) }} className="flex gap-2">
          <div className="relative min-w-0 flex-1">
            <SearchIcon size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-neutral-500" />
            <input
              type="text"
              inputMode="search"
              value={search.query}
              onChange={e => { search.setQuery(e.target.value); search.setOpen(true) }}
              onFocus={() => search.setOpen(true)}
              // Keyboard closed without new words: the results already there come back
              onBlur={() => { if (query && search.query === query) search.setOpen(false) }}
              onKeyDown={search.onKeyDown}
              placeholder="Search videos"
              aria-label="Search videos"
              aria-controls="phone-search-list"
              autoComplete="off"
              enterKeyHint="search"
              className="w-full rounded-full bg-neutral-800 py-2.5 pl-10 pr-10 text-base text-primary
                         placeholder:text-neutral-500 outline-none focus:ring-2 focus:ring-red-600"
            />
            {search.query && (
              <button type="button" onClick={() => { search.setQuery(''); search.setOpen(true) }} aria-label="Clear search"
                className="absolute right-1 top-1/2 -translate-y-1/2 rounded-full p-2.5 text-neutral-400 hover:text-primary">
                <X size={16} />
              </button>
            )}
          </div>
          <div className="w-28 shrink-0">
            <ServiceSelector value={service} onChange={changeService} className="h-11 text-base" />
          </div>
        </form>
        {search.showList && (
          <div id="phone-search-list" role="listbox" aria-label="Search suggestions" className="-mx-1 mt-2">
            <SearchEntries search={search} idPrefix="phone-search" />
          </div>
        )}
      </div>
      <OtherSideSearch current="videos" query={query} className="px-4 pt-1 md:px-6 md:pt-4" />
      <div className={search.showList ? 'hidden md:block' : undefined}>
        <Results query={query} service={service} />
      </div>
    </>
  )
}

function Results({ query, service }: { query: string; service: string }) {
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['search', query, service],
    queryFn:  () => extractorApi.search(query, service),
    enabled:  query.length > 0,
    staleTime: 1000 * 60 * 5,
  })

  if (!query)            return <div className="hidden md:block"><EmptyState icon="🔍" title="Search for something" /></div>
  if (isLoading)         return <div className="p-6"><VideoGridSkeleton label={`Searching ${service} for "${query}"`} /></div>
  if (isError)           return <ErrorMessage message="Search failed." onRetry={refetch} />
  if (!data?.items.length) return (
    <EmptyState icon="😕" title="No results found"
      subtitle={`Nothing found for "${query}" on ${service}`} />
  )

  return (
    <div className="p-6">
      <p className="text-neutral-400 text-sm mb-4">
        Results for{' '}
        <span className="text-primary font-medium">"{query}"</span>
        {' '}on{' '}
        <span className="text-red-400 font-medium capitalize">{service}</span>
      </p>
      <VideoGrid videos={data.items} />
    </div>
  )
}
