/**
 * Tells whoever plays saved files that one was removed from this device. A blob: link made from the deleted pieces
 * can't be read any more, and the browser reports no error: it just plays silence (#182).
 */
type Listener = (id: string) => void

const listeners = new Set<Listener>()

export function onSavedSongRemoved(listener: Listener): void {
  listeners.add(listener)
}

/** `id` is the song's or episode's own id */
export function savedSongRemoved(id: string): void {
  for (const listener of listeners) listener(id)
}
