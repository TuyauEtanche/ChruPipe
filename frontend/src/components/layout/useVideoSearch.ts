/**
 * What a video search box does, shared by the top bar (computers) and the
 * Search page (phones): recent searches and suggestions while typing (see
 * searchSuggest.ts), the arrow keys, and submitting.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { extractorApi } from '../../api/client'
import { useAppStore } from '../../store/useAppStore'
import { buildEntries, createSuggester, IDLE, moveActive, type SuggestState } from './searchSuggest'

export function useVideoSearch({ service, enabled = true, startOpen = false, replace = false }: {
  service: string
  enabled?: boolean
  startOpen?: boolean
  /** Submitting replaces the address instead of adding to the history */
  replace?: boolean
}) {
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(startOpen)
  const { addRecentSearch, recentSearches, removeRecentSearch } = useAppStore()

  const submit = (text: string) => {
    const searchQuery = text.trim()
    if (!searchQuery) return
    addRecentSearch(searchQuery)
    setQuery(searchQuery)
    setOpen(false)
    navigate(`/search?q=${encodeURIComponent(searchQuery)}&service=${service}`, { replace })
  }

  const matching = recentSearches.filter(search =>
    !query.trim() || search.toLowerCase().includes(query.trim().toLowerCase())
  )

  // Suggestions from the backend: debounced, stale answers dropped
  const [suggest, setSuggest] = useState<SuggestState>(IDLE)
  const [active, setActive] = useState(-1)
  const suggester = useRef<ReturnType<typeof createSuggester> | null>(null)
  useEffect(() => {
    const s = createSuggester({
      fetch: (q, svc, signal) => extractorApi.suggestions(q, svc, signal),
      onChange: setSuggest,
    })
    suggester.current = s
    return () => s.cancel()
  }, [])
  useEffect(() => {
    // Closing the list keeps the last answer, so reopening it is instant
    if (!enabled) suggester.current?.cancel()
    else if (open) suggester.current?.update(query, service)
  }, [query, service, open, enabled])

  const recentShown = query.trim() ? matching.slice(0, 4) : matching
  const entries = useMemo(
    () => buildEntries(recentShown, suggest.items),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [recentShown.join('\u0000'), suggest.items],
  )
  const hasQuery = query.trim().length >= 2
  const showList = open && (entries.length > 0 || (hasQuery && suggest.status !== 'idle'))
  useEffect(() => setActive(-1), [entries.length, query, open])

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      if (open) { e.preventDefault(); setOpen(false) }
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!open) { setOpen(true); return }
      if (entries.length) { e.preventDefault(); setActive(a => moveActive(a, entries.length, e.key as 'ArrowDown' | 'ArrowUp')) }
    } else if (e.key === 'Enter' && open && active >= 0 && entries[active]) {
      e.preventDefault()
      submit(entries[active].text)
    }
  }

  return { query, setQuery, open, setOpen, submit, entries, active, suggest, hasQuery, showList, onKeyDown, removeRecentSearch }
}

export type VideoSearch = ReturnType<typeof useVideoSearch>
