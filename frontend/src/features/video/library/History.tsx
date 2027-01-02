// History.tsx
import { useHistory, useDeleteHistory, useClearHistory } from '../../../hooks'
import { LoadingSpinner, EmptyState } from '../../../components/common'
import { useNavigate } from 'react-router-dom'
import VideoMenuButton from '../../../videoMenu/VideoMenuButton'
import { rowVideo } from '../../../videoMenu/rowVideo'
import { useRowFocus } from '../../../videoMenu/useRowFocus'
import { watchPath, thumbnailUrl } from '../../../utils/playback'
import { Trash2, Download, Upload } from 'lucide-react'
import PageMenu from '../../../components/ui/PageMenu'
import { showMessage } from '../../../components/ui/snackbarStore'
import { downloadJson } from '../../../utils/download'
import { useQueryClient } from '@tanstack/react-query'
import { historyApi } from '../../../api/client'
import { useSides } from '../../../mode/useSides'
import { confirmClear, sidesOn, visibleHistory } from '../../../utils/clearHistory'

export function History() {
  const { data: everything, isLoading } = useHistory()
  const on = sidesOn(useSides())
  // A side's entries are only hidden while the side is off: export, import and Clear All still cover them
  const data = visibleHistory(everything, on)
  const deleteOne = useDeleteHistory()
  const clearAll = useClearHistory()
  const qc = useQueryClient()
  const navigate = useNavigate()
  const handleExport = async () => {
    try {
      const items = await historyApi.export()
      downloadJson('history-export.json', { schemaVersion: 1, type: 'history', data: items })
      showMessage('History exported')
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
      const summary = await historyApi.import(payload)
      qc.invalidateQueries({ queryKey: ['history'] })
      showMessage(`${summary.added} added · ${summary.updated} updated`)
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
        <h1 className="text-2xl font-bold">Watch History</h1>
        <PageMenu actions={[
          { label: 'Export', icon: Download, run: handleExport },
          { label: 'Import', icon: Upload, run: () => document.getElementById('history-import-input')?.click() },
          { label: 'Clear All', icon: Trash2, danger: true, run: () => { if (confirmClear(everything, on)) clearAll.mutate() } },
        ]} />
      </div>

      <input id="history-import-input" type="file" accept="application/json" className="hidden" onChange={handleImport} />

      {!data?.length ? (
        <EmptyState icon="🕐" title="No watch history" subtitle="Videos you watch will appear here." />
      ) : (
        <div className="space-y-2" {...rows}>
          {data.map((item) => (
            <div key={item.id} className="flex items-center gap-3 p-3 bg-neutral-900 rounded-xl hover:bg-neutral-800 transition-colors">
              <img
                src={thumbnailUrl(item.thumbnailUrl)} alt={item.title} referrerPolicy="no-referrer"
                className="w-28 aspect-video object-cover rounded-lg bg-neutral-800 shrink-0 cursor-pointer"
                onClick={() => navigate(watchPath({ id: item.videoId, url: item.url, service: item.service }))}
                onError={(e) => { (e.target as HTMLImageElement).style.display = 'none' }}
              />
              <div className="flex-1 min-w-0 cursor-pointer" onClick={() => navigate(watchPath({ id: item.videoId, url: item.url, service: item.service }))}>
                <p className="font-medium text-sm line-clamp-2 [overflow-wrap:anywhere]">{item.title}</p>
                <p className="text-xs text-neutral-400 mt-1">{item.uploader}</p>
                <p className="text-xs text-neutral-500 mt-0.5">{new Date(item.watchedAt).toLocaleString()}</p>
              </div>
              {item.service !== 'movies' && <VideoMenuButton video={rowVideo(item)} noHide />}
              <button onClick={() => deleteOne.mutate(item.id)} aria-label={`Remove ${item.title} from history`} title="Remove from history" className="p-2 hover:bg-neutral-700 rounded-lg text-neutral-400 hover:text-primary transition-colors shrink-0">
                <Trash2 size={16} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

export default History
