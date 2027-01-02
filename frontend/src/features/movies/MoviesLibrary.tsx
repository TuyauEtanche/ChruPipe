/** Movies & TV library: My list, then what you watched */
import { Trash2 } from 'lucide-react'
import { useDeleteHistory, useHistory, useRemoveFromWatchlist, useWatchlist } from '../../hooks'
import { isMoviesId, moviesPathOf } from './ids'
import { latestPerTitle, progressOf } from './library'
import PosterCard, { GRID } from './PosterCard'

const REMOVE = 'mt-1 inline-flex items-center gap-1 text-xs text-neutral-500 hover:text-primary'

export default function MoviesLibrary() {
  const { data: list } = useWatchlist()
  const { data: history } = useHistory()
  const remove = useRemoveFromWatchlist()
  const forget = useDeleteHistory()
  const saved = list?.filter(entry => isMoviesId(entry.videoId)) ?? []
  const watched = latestPerTitle(history)
  return (
    <div className="space-y-8 p-4 md:p-6">
      <section>
        <h2 className="mb-3 text-lg font-semibold">My list</h2>
        {saved.length === 0 && <p className="text-sm text-neutral-400">Films and shows you add appear here.</p>}
        <div className={GRID}>
          {saved.map(entry => (
            <div key={entry.id}>
              <PosterCard to={moviesPathOf(entry.videoId)} name={entry.title} poster={entry.thumbnailUrl} />
              <button type="button" className={REMOVE} onClick={() => remove.mutate(entry.id)}
                aria-label={`Remove ${entry.title} from My list`}>
                <Trash2 size={12} /> Remove
              </button>
            </div>
          ))}
        </div>
      </section>
      <section>
        <h2 className="mb-3 text-lg font-semibold">Watched</h2>
        {watched.length === 0 && <p className="text-sm text-neutral-400">What you play appears here.</p>}
        <div className={GRID}>
          {watched.map(entry => (
            <div key={entry.id}>
              <PosterCard to={moviesPathOf(entry.videoId)} name={entry.title} poster={entry.thumbnailUrl}
                note={entry.uploader} progress={progressOf(entry)} />
              <button type="button" className={REMOVE} onClick={() => forget.mutate(entry.id)}
                aria-label={`Remove ${entry.title} from history`}>
                <Trash2 size={12} /> Remove
              </button>
            </div>
          ))}
        </div>
      </section>
    </div>
  )
}
