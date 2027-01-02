import { useRef, type ChangeEvent } from 'react'
import { Trash2, X, Download, Upload } from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import { useAppStore } from '../../store/useAppStore'
import { useClearHistory, useHistory } from '../../hooks'
import { useSides } from '../../mode/useSides'
import { confirmClear, sidesOn } from '../../utils/clearHistory'
import { appDataApi } from '../../api/client'
import { invalidateFollows } from '../../features/podcast/podcastData'
import SettingsCard from '../../components/settings/ui/SettingsCard'
import SettingRow from '../../components/settings/ui/SettingRow'
import MoviesPrivacy from '../../features/movies/MoviesPrivacy'
import type { ShowToast } from './toast'
import { confirmClearSearches } from './clearSearches'
import { importMessage } from './importMessage'

export default function PrivacySettings({ showToast }: { showToast: ShowToast }) {
  const clearHistory = useClearHistory()
  const history = useHistory()
  const on = sidesOn(useSides())
  const queryClient = useQueryClient()
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const downloadJson = (fileName: string, payload: unknown) => {
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = fileName
    anchor.click()
    URL.revokeObjectURL(url)
  }

  const handleExportAll = async () => {
    try {
      const payload = await appDataApi.exportAll()
      downloadJson('stavecast-data-export.json', payload)
      showToast('Data exported')
    } catch {
      showToast('Export failed', 'error')
    }
  }

  const handleImportAll = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return

    try {
      const payload = JSON.parse(await file.text())
      const summary = await appDataApi.importAll(payload)
      queryClient.invalidateQueries({ queryKey: ['history'] })
      queryClient.invalidateQueries({ queryKey: ['watchlist'] })
      queryClient.invalidateQueries({ queryKey: ['playlists'] })
      queryClient.invalidateQueries({ queryKey: ['subscriptions'] })
      invalidateFollows(queryClient)
      showToast(importMessage(summary), 'success')
    } catch {
      showToast('Import failed', 'error')
    } finally {
      event.target.value = ''
    }
  }

  const {
    recentSearches, removeRecentSearch, clearRecentSearches,
  } = useAppStore()

  return (
    <div className="space-y-10">
      <SettingsCard title="History and searches">
        <SettingRow
          label="Watch history"
          description="Saved on the server for your profile only. Never shared."
          scope="profile"
        >
          <button
            onClick={() => {
              if (confirmClear(history.data, on, 'Clear all watch history?')) clearHistory.mutate()
            }}
            // Which warning to show depends on what's in the history
            disabled={history.isLoading}
            className="btn-secondary text-sm flex items-center gap-1.5"
          >
            <Trash2 size={13} /> Clear history
          </button>
        </SettingRow>

        <SettingRow
          label="Recent searches"
          description={`${recentSearches.length} saved search${recentSearches.length !== 1 ? 'es' : ''}`}
          scope="device"
        >
          <button
            onClick={() => confirmClearSearches(clearRecentSearches)}
            className="btn-secondary text-sm flex items-center gap-1.5"
            disabled={recentSearches.length === 0}
          >
            <Trash2 size={13} /> Clear searches
          </button>
        </SettingRow>
        {recentSearches.length > 0 && (
          <div className="border-t border-neutral-800 pt-3 space-y-1">
            {recentSearches.map(search => (
              <div key={search} className="flex items-center justify-between gap-3 text-sm">
                <span className="truncate text-neutral-300">{search}</span>
                <button
                  type="button"
                  onClick={() => removeRecentSearch(search)}
                  className="p-1 text-neutral-500 hover:text-primary rounded"
                  aria-label={`Remove ${search} from recent searches`}
                  title="Remove search"
                >
                  <X size={14} />
                </button>
              </div>
            ))}
          </div>
        )}
      </SettingsCard>

      {on.movies && <MoviesPrivacy showToast={showToast} />}

      {/* ── Data backup ─────────────────────────────────── */}
      <SettingsCard title="Data backup">
        <SettingRow
          label="Export your data"
          description="Channels, playlists, history, Watch later, and followed podcasts with their progress and saved episodes for your profile."
          scope="profile"
        >
          <button onClick={handleExportAll} className="btn-secondary text-sm flex items-center gap-1.5">
            <Download size={13} /> Export
          </button>
        </SettingRow>

        <SettingRow
          label="Import your data"
          description="Restore a previously exported backup file."
          scope="profile"
        >
          <button onClick={() => fileInputRef.current?.click()} className="btn-secondary text-sm flex items-center gap-1.5">
            <Upload size={13} /> Import
          </button>
          <input ref={fileInputRef} type="file" accept="application/json" className="hidden" onChange={handleImportAll} />
        </SettingRow>
      </SettingsCard>
    </div>
  )
}
