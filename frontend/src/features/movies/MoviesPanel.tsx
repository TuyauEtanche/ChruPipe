/** Computers, Movies & TV: what you haven't finished, on the left */
import { NavLink } from 'react-router-dom'
import LibraryShell, { PANEL_WIDTH } from '../../components/library/LibraryShell'
import { useHistory } from '../../hooks'
import { moviesPathOf } from './ids'
import { continueWatching, progressOf } from './library'
import { Poster } from './PosterCard'

export default function MoviesPanel() {
  const { data: history, isLoading } = useHistory()
  const unfinished = continueWatching(history)
  return (
    <LibraryShell label="Library" title="Library" to="/movies/library" width={PANEL_WIDTH}>
      {unfinished.map(entry => (
        <NavLink key={entry.videoId} to={moviesPathOf(entry.videoId)} className="flex items-center gap-3 rounded-md p-2 hover:bg-neutral-800">
          <Poster url={entry.thumbnailUrl} name="" className="w-10 shrink-0" />
          <span className="min-w-0 flex-1">
            <span className="line-clamp-2 text-sm [overflow-wrap:anywhere]">{entry.title}</span>
            <span className="mt-1 block h-1 overflow-hidden rounded-full bg-neutral-700">
              <span className="block h-full bg-red-500" style={{ width: `${progressOf(entry)}%` }} />
            </span>
          </span>
        </NavLink>
      ))}
      {!isLoading && unfinished.length === 0 && (
        <p className="px-2 py-4 text-sm text-neutral-400">Films and shows you start will appear here.</p>
      )}
    </LibraryShell>
  )
}
