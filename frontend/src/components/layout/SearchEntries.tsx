/** The rows of a video search list: recent searches and suggestions */
import { Clock3, Search, X } from 'lucide-react'
import type { VideoSearch } from './useVideoSearch'

export default function SearchEntries({ search, idPrefix }: { search: VideoSearch; idPrefix: string }) {
  const { entries, active, suggest, hasQuery, submit, removeRecentSearch } = search
  return (
    <>
      {entries.map((entry, i) => (
        <div
          key={`${entry.kind}:${entry.text}`}
          id={`${idPrefix}-opt-${i}`}
          role="option"
          aria-selected={i === active}
          className={`flex items-center gap-2 px-3 md:py-2 ${i === active ? 'bg-neutral-800' : 'hover:bg-neutral-800'}`}
        >
          <button
            type="button"
            tabIndex={-1}
            onMouseDown={event => event.preventDefault()}
            onClick={() => submit(entry.text)}
            className="flex items-center gap-2 min-w-0 flex-1 text-left text-sm text-neutral-300 hover:text-primary py-0.5 min-h-11 md:min-h-0"
          >
            {entry.kind === 'recent'
              ? <Clock3 size={14} className="shrink-0 text-neutral-500" aria-label="Recent search" />
              : <Search size={14} className="shrink-0 text-neutral-500" aria-hidden="true" />}
            <span className="truncate">{entry.text}</span>
          </button>
          {entry.kind === 'recent' && (
            <button
              type="button"
              tabIndex={-1}
              onMouseDown={event => event.preventDefault()}
              onClick={() => removeRecentSearch(entry.text)}
              className="flex min-h-11 min-w-11 items-center justify-center text-neutral-500 hover:text-primary rounded md:-m-1 md:min-h-0 md:min-w-0 md:p-2"
              aria-label={`Remove ${entry.text} from recent searches`}
              title="Remove search"
            >
              <X size={14} />
            </button>
          )}
        </div>
      ))}
      {hasQuery && suggest.status === 'loading' && suggest.items.length === 0 && (
        <p className="px-3 py-2 text-xs text-neutral-500" role="status">Loading suggestions…</p>
      )}
      {hasQuery && suggest.status === 'error' && (
        <p className="px-3 py-2 text-xs text-neutral-500" role="status">Suggestions unavailable. Press Enter to search.</p>
      )}
    </>
  )
}
