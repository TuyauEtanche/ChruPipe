/** Computers, Videos: your library on the left, the same rows as /library */
import { useState } from 'react'
import { Plus } from 'lucide-react'
import { FilterChips, LibraryRow, SortButton } from '../../../components/library/LibraryParts'
import { useAppStore } from '../../../store/useAppStore'
import { NewPlaylistSheet } from './Library'
import LibraryShell, { PANEL_WIDTH } from '../../../components/library/LibraryShell'
import LibraryStatus from './LibraryStatus'
import PanelTabLink from '../../../components/library/PanelTabLink'
import { useVideoLibrary } from './useVideoLibrary'
import { VIDEO_LIBRARY_FILTERS } from './videoLibrary'

export default function VideoPanel() {
  const [creating, setCreating] = useState(false)
  const library = useVideoLibrary()
  return (
    <>
      <LibraryShell label="Library" title="Library" to="/library" width={PANEL_WIDTH}
        action={
          <button type="button" onClick={() => setCreating(true)} aria-label="New playlist" title="New playlist"
            className="flex h-8 w-8 items-center justify-center rounded-full bg-neutral-800 hover:bg-neutral-700">
            <Plus size={16} />
          </button>
        }
        controls={<>
          <PanelTabLink mode="videos" tabId="subscriptions" />
          <FilterChips options={VIDEO_LIBRARY_FILTERS} value={library.filter}
            onChange={videoLibraryFilter => useAppStore.setState({ videoLibraryFilter })} className="overflow-x-auto px-4 pb-2" />
          <div className="px-4 pb-2">
            <SortButton value={library.sort} onChange={videoLibrarySort => useAppStore.setState({ videoLibrarySort })} />
          </div>
        </>}>
        <LibraryStatus library={library} />
        {library.items.map(item => <LibraryRow key={item.key} item={item} />)}
      </LibraryShell>
      {creating && <NewPlaylistSheet onClose={() => setCreating(false)} />}
    </>
  )
}
