/** Computers, Archive: what you haven't finished, on the left */
import { NavLink } from 'react-router-dom'
import LibraryShell, { PANEL_WIDTH } from '../../components/library/LibraryShell'
import PanelTabLink from '../../components/library/PanelTabLink'
import { useHistory } from '../../hooks'
import { thumbnailUrl, watchPath } from '../../utils/playback'
import { continueWatching, historyVideo } from './history'

export default function ArchivePanel() {
  const { data: history, isLoading } = useHistory()
  const unfinished = continueWatching(history)
  return (
    <LibraryShell label="Library" title="Library" to="/archive/library" width={PANEL_WIDTH}
      controls={<PanelTabLink mode="archive" tabId="streamers" />}>
      {unfinished.map(entry => (
        <NavLink key={entry.videoId} to={watchPath(historyVideo(entry))}
          className="flex items-center gap-3 rounded-md p-2 hover:bg-neutral-800">
          <img src={thumbnailUrl(entry.thumbnailUrl)} alt="" loading="lazy"
            className="aspect-video w-20 shrink-0 rounded bg-neutral-800 object-cover"
            onError={e => { e.currentTarget.style.visibility = 'hidden' }} />
          <span className="min-w-0 flex-1">
            <span className="line-clamp-2 text-sm [overflow-wrap:anywhere]">{entry.title}</span>
            <span className="mt-1 block h-1 overflow-hidden rounded-full bg-neutral-700">
              <span className="block h-full bg-red-500"
                style={{ width: `${entry.duration > 0 ? Math.min(100, Math.round(100 * entry.watchedSeconds / entry.duration)) : 0}%` }} />
            </span>
          </span>
        </NavLink>
      ))}
      {!isLoading && unfinished.length === 0 && (
        <p className="px-2 py-4 text-sm text-neutral-400">VODs you start will appear here.</p>
      )}
    </LibraryShell>
  )
}
