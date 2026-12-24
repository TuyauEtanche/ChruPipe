/** The short lines when the lists failed or are still on their way */
import type { useVideoLibrary } from './useVideoLibrary'

export default function LibraryStatus({ library }: { library: ReturnType<typeof useVideoLibrary> }) {
  if (library.failed) {
    return (
      <div className="mt-2 flex items-center gap-3 px-2 text-sm text-red-400">
        <span>Couldn't load all of your library.</span>
        <button type="button" onClick={library.retry} className="min-h-11 rounded-lg bg-neutral-800 px-4 text-primary">Retry</button>
      </div>
    )
  }
  if (library.arrived || library.loading) return null
  return <p className="mt-2 px-2 text-sm text-neutral-400">Your playlists and channels need a connection.</p>
}
