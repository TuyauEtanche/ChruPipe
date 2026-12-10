/**
 * Search suggestions for the Videos search box: a debounced, cancellable
 * fetcher that never lets an older answer replace a newer one, plus the pure
 * helpers the dropdown uses (merging with recent searches, keyboard moves).
 * Failures only hide the suggestions; searching itself never depends on them.
 */

export const SUGGEST_MIN_CHARS = 2
export const SUGGEST_DELAY_MS = 200

export type SuggestState =
  | { status: 'idle'; items: string[] }
  | { status: 'loading'; items: string[] }
  | { status: 'ready'; items: string[] }
  | { status: 'error'; items: string[] }

export const IDLE: SuggestState = { status: 'idle', items: [] }

interface SuggesterOptions {
  fetch: (query: string, service: string, signal: AbortSignal) => Promise<string[]>
  onChange: (state: SuggestState) => void
  delayMs?: number
  minChars?: number
  /** Injected for tests */
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (id: unknown) => void
}

export function createSuggester(opts: SuggesterOptions) {
  const delay = opts.delayMs ?? SUGGEST_DELAY_MS
  const minChars = opts.minChars ?? SUGGEST_MIN_CHARS
  const setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
  const clearTimer = opts.clearTimer ?? (id => clearTimeout(id as ReturnType<typeof setTimeout>))

  let timer: unknown = null
  let controller: AbortController | null = null
  let generation = 0
  // The last good answer stays on screen while the next one loads, so the list doesn't flicker
  let lastItems: string[] = []

  const stop = () => {
    if (timer !== null) { clearTimer(timer); timer = null }
    controller?.abort()
    controller = null
    generation++
  }

  return {
    /** Call on every change of the text or the service. */
    update(rawQuery: string, service: string) {
      stop()
      const query = rawQuery.trim()
      if (query.length < minChars) {
        lastItems = []
        opts.onChange(IDLE)
        return
      }
      const mine = generation
      timer = setTimer(() => {
        timer = null
        const ctl = new AbortController()
        controller = ctl
        opts.onChange({ status: 'loading', items: lastItems })
        opts.fetch(query, service, ctl.signal).then(
          items => {
            if (mine !== generation) return // a newer query took over
            lastItems = items
            opts.onChange({ status: 'ready', items })
          },
          () => {
            if (mine !== generation) return
            lastItems = []
            opts.onChange({ status: 'error', items: [] })
          },
        )
      }, delay)
    },
    /** Drop anything pending (dropdown closed, component gone). */
    cancel() {
      stop()
      lastItems = []
    },
  }
}

export type DropdownEntry =
  | { kind: 'recent'; text: string }
  | { kind: 'suggestion'; text: string }

/** Recent searches first, then suggestions that aren't already listed as a recent search. */
export function buildEntries(recent: string[], suggestions: string[]): DropdownEntry[] {
  const seen = new Set(recent.map(r => r.toLowerCase()))
  const extra = suggestions.filter(s => !seen.has(s.toLowerCase()))
  return [
    ...recent.map(text => ({ kind: 'recent' as const, text })),
    ...extra.map(text => ({ kind: 'suggestion' as const, text })),
  ]
}

/** Arrow-key movement through [count] entries; -1 means "none highlighted" (the typed text). */
export function moveActive(current: number, count: number, key: 'ArrowDown' | 'ArrowUp'): number {
  if (count <= 0) return -1
  if (key === 'ArrowDown') return current + 1 >= count ? -1 : current + 1
  return current <= -1 ? count - 1 : current - 1
}
