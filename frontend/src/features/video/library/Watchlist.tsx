import { useWatchlist, useRemoveFromWatchlist } from '../../../hooks'
import { LoadingSpinner, EmptyState } from '../../../components/common'
import VideoMenuButton from '../../../videoMenu/VideoMenuButton'
import { rowVideo } from '../../../videoMenu/rowVideo'
import { useSides } from '../../../mode/useSides'
import { sidesOn, visibleHistory } from '../../../utils/clearHistory'
import { isMoviesId } from '../../movies/ids'
import { useRowFocus } from '../../../videoMenu/useRowFocus'
import { useNavigate } from 'react-router-dom'
import { watchPath, thumbnailUrl } from '../../../utils/playback'
import { Trash2, Download, Upload } from 'lucide-react'
import PageMenu from '../../../components/ui/PageMenu'
import { showMessage } from '../../../components/ui/snackbarStore'
import { downloadJson } from '../../../utils/download'
import { useQueryClient } from '@tanstack/react-query'
import { watchlistApi } from '../../../api/client'

export default function Watchlist() {
  const { data: everything, isLoading } = useWatchlist()
  const on = sidesOn(useSides())
  // Movies & TV entries are hidden while that side is off; export and import still cover them
  const data = visibleHistory(everything, { ...on, archive: true })
  const remove = useRemoveFromWatchlist()
  const qc = useQueryClient()
  const navigate = useNavigate()
  const handleExport = async () => {
    try {
      const items = await watchlistApi.export()
      downloadJson('watchlist-export.json', { schemaVersion: 1, type: 'watchlist', data: items })
      showMessage('Watch later list exported')
    } catch {
      showMessage('Export failed')
    }
  }

  const handleImport = async (event: any) => {
    const file = event.target.files?.[0]
    if (!file) return

    try {
      const text = await file.text()
      const payload = JSON.parse(text)
      const summary = await watchlistApi.import(payload)
      qc.invalidateQueries({ queryKey: ['watchlist'] })
      showMessage(`${summary.added} added · ${summary.alreadyExisted} already existed`)
    } catch {
      showMessage('Import failed')
    } finally {
      event.target.value = ''
    }
  }

  const rows = useRowFocus(data?.length ?? 0)

  if (isLoading) return <LoadingSpinner />

  return (
    <div className="p-6">
      <div className="flex items-center justify-between mb-6 gap-3">
        <h1 className="text-2xl font-bold">Watch later</h1>
        <PageMenu actions={[
          { label: 'Export', icon: Download, run: handleExport },
          { label: 'Import', icon: Upload, run: () => document.getElementById('watchlist-import-input')?.click() },
        ]} />
      </div>

      <input id="watchlist-import-input" type="file" accept="application/json" className="hidden" onChange={handleImport} />

      {!data?.length ? (
        <EmptyState icon="🔖" title="Nothing saved to watch later"
          subtitle="Tap Save on any video to add it here." />
      ) : (
        <div className="space-y-2" {...rows}>
          {data.map((item) => (
            <div key={item.id} className="flex items-center gap-3 p-3 bg-neutral-900 rounded-xl hover:bg-neutral-800 transition-colors">
              <img
                src={thumbnailUrl(item.thumbnailUrl)} alt={item.title} referrerPolicy="no-referrer"
                className="w-28 aspect-video object-cover rounded-lg bg-neutral-800 shrink-0 cursor-pointer"
                onClick={() => navigate(watchPath({ id: item.videoId, url: item.url }))}
                onError={(e) => { (e.target as HTMLImageElement).style.display = 'none' }}
              />
              <div className="flex-1 min-w-0 cursor-pointer" onClick={() => navigate(watchPath({ id: item.videoId, url: item.url }))}>
                <p className="font-medium text-sm line-clamp-2 [overflow-wrap:anywhere]">{item.title}</p>
                <p className="text-xs text-neutral-400 mt-1">{item.uploader}</p>
              </div>
              {!isMoviesId(item.videoId) && <VideoMenuButton video={rowVideo(item)} noHide />}
              <button onClick={() => remove.mutate(item.id)} aria-label={`Remove ${item.title} from Watch later`} title="Remove from Watch later"
                className="p-2 hover:bg-neutral-700 rounded-lg text-neutral-400 hover:text-primary transition-colors shrink-0">
                <Trash2 size={16} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
