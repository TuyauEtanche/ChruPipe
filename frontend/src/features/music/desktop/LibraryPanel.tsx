/**
 * Computers, ChruPipe Music: "Your Library" on the left instead of the menu.
 * Create, filter chips, sort and the list (same as the phone page: the chip
 * and order are shared), with the "Downloading 3 of 12" bar.
 */
import { useState } from 'react'
import { Plus } from 'lucide-react'
import CreateSheet from '../CreateSheet'
import LibraryShell from '../../../components/library/LibraryShell'
import { DownloadingBar, FilterChips, LibraryRow, SortButton } from '../../../components/library/LibraryParts'
import { useMusicStore } from '../../../player/useMusicStore'
import { setLibraryFilter, setLibrarySort, useYourLibrary } from '../useYourLibrary'
import { LIBRARY_FILTERS } from '../yourLibrary'
import { emptyLibraryHint } from '../yourLibrary'

export default function LibraryPanel() {
  const [creating, setCreating] = useState(false)
  const filter = useMusicStore(s => s.libraryFilter)
  const sort = useMusicStore(s => s.librarySort)
  const { items, downloading, downloadProgress } = useYourLibrary()

  return (
    <>
      <LibraryShell label="Your Library" title="Your Library" to="/music/library" width="w-72 lg:w-80"
        action={
          <button type="button" onClick={() => setCreating(true)}
            className="flex items-center gap-1.5 rounded-full bg-neutral-800 px-3 py-1.5 text-sm font-semibold hover:bg-neutral-700">
            <Plus size={16} /> Create
          </button>
        }
        controls={<>
          <FilterChips options={LIBRARY_FILTERS} value={filter} onChange={setLibraryFilter} className="overflow-x-auto px-4 pb-2" />
          <div className="px-4 pb-2"><SortButton value={sort} onChange={setLibrarySort} /></div>
          {downloading && <div className="px-3 pb-2"><DownloadingBar line={downloading} progress={downloadProgress} /></div>}
        </>}>
        {items.map(item => <LibraryRow key={item.key} item={item} />)}
        {items.length === 0 && <p className="px-2 py-4 text-sm text-neutral-400">{emptyLibraryHint(filter, false)}</p>}
      </LibraryShell>
      {creating && <CreateSheet onClose={() => setCreating(false)} />}
    </>
  )
}
