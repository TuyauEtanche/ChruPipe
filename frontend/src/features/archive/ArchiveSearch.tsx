/** Search across every streamer's VODs. The words live in the address (?q=). */
import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Search as SearchIcon, X } from 'lucide-react'
import VideoGrid from '../../components/video/VideoGrid'
import OtherSideSearch from '../../components/layout/OtherSideSearch'
import { useAllVods, vodExtras } from './allVods'
import { filterVods, PAGE_SIZE } from './ArchiveList'
import Pager from './Pager'

export default function ArchiveSearch() {
  const [params, setParams] = useSearchParams()
  const query = params.get('q') ?? ''
  const { sources, vods, isLoading, isError } = useAllVods()
  // The page belongs to these words: new words start again at the first one
  const [paging, setPaging] = useState({ query, page: 0 })
  const page = paging.query === query ? paging.page : 0
  const found = useMemo(() => (query.trim() ? filterVods(vods, null, query) : []), [vods, query])
  const visible = found.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)
  const change = (next: string) => setParams(next ? { q: next } : {}, { replace: true })

  return (
    <div className="space-y-4 p-4 md:p-6">
      <form role="search" onSubmit={e => { e.preventDefault(); (document.activeElement as HTMLElement | null)?.blur() }}
        // Computers type in the top bar
        className="relative max-w-xl md:hidden">
        <SearchIcon size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-neutral-500" />
        <input
          type="text" inputMode="search" enterKeyHint="search" autoComplete="off"
          value={query} onChange={e => change(e.target.value)}
          placeholder="Search VODs" aria-label="Search VODs"
          className="w-full rounded-full bg-neutral-800 py-2.5 pl-10 pr-10 text-base text-primary
                     placeholder:text-neutral-500 outline-none focus:ring-2 focus:ring-red-600"
        />
        {query && (
          <button type="button" onClick={() => change('')} aria-label="Clear search"
            className="absolute right-1 top-1/2 -translate-y-1/2 rounded-full p-2.5 text-neutral-400 hover:text-primary">
            <X size={16} />
          </button>
        )}
      </form>
      <OtherSideSearch current="archive" query={query.trim()} className="px-1" />
      {isError && <p className="px-1 text-red-400">Couldn't load all the VODs.</p>}
      {query.trim() && isLoading && <p className="px-1 text-neutral-400">Loading…</p>}
      {query.trim() && !isLoading && found.length === 0 && <p className="px-1 text-neutral-400">No VODs found.</p>}
      <VideoGrid videos={visible.map(v => v.video)} cardExtras={vodExtras(visible, sources)} />
      <Pager page={page} pages={Math.ceil(found.length / PAGE_SIZE)} onPage={next => setPaging({ query, page: next })} />
    </div>
  )
}
