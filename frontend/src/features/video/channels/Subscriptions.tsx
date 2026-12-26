import { useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { useSubscriptions, useUnsubscribe, useUnsubscribeMany } from '../../../hooks'
import { LoadingSpinner, EmptyState } from '../../../components/common'
import { BellOff, Download, Trash2, Upload } from 'lucide-react'
import { subscriptionApi } from '../../../api/client'
import ChannelAvatar from '../../../components/common/ChannelAvatar'
import PageMenu from '../../../components/ui/PageMenu'
import { showMessage } from '../../../components/ui/snackbarStore'
import { downloadFile } from '../../../utils/download'

function formatSubscribedAt(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'Added date unavailable'

  return `Added ${date.toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  })}`
}

export async function exportChannels(format: 'json' | 'txt') {
  try {
    const payload = await subscriptionApi.export(format)
    downloadFile(
      `subscriptions.${format}`,
      format === 'json' ? JSON.stringify(payload, null, 2) : String(payload),
      format === 'json' ? 'application/json' : 'text/plain;charset=utf-8',
    )
  } catch {
    showMessage('Export failed')
  }
}

export async function importChannels(input: HTMLInputElement, replace: boolean, onImported: () => void) {
  const file = input.files?.[0]
  if (!file) return
  try {
    const format = file.name.toLowerCase().endsWith('.json') ? 'json' : 'txt'
    const payload = await file.text()
    if (replace && !window.confirm('Replace all existing subscriptions with this import?')) return
    const summary = await subscriptionApi.import(format, payload, replace)
    showMessage(`${summary.added} added, ${summary.updated} updated, ${summary.removed} removed, ${summary.alreadySubscribed} already subscribed`)
    onImported()
  } catch {
    showMessage('Import failed')
  } finally {
    // So that choosing the same file again works
    input.value = ''
  }
}

export default function Subscriptions() {
  const { data, isLoading } = useSubscriptions()
  const unsubscribe = useUnsubscribe()
  const unsubscribeMany = useUnsubscribeMany()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const inputRef = useRef<HTMLInputElement | null>(null)
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set())
  const [replaceOnImport, setReplaceOnImport] = useState(false)

  const handleExport = (format: 'json' | 'txt') => exportChannels(format)

  const handleImportFile = (event: React.ChangeEvent<HTMLInputElement>) =>
    importChannels(event.target, replaceOnImport, () => {
      setSelectedIds(new Set())
      queryClient.invalidateQueries({ queryKey: ['subscriptions'] })
      queryClient.invalidateQueries({ queryKey: ['feed'] })
    })

  const toggleSelection = (id: number) => {
    setSelectedIds(current => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const toggleSelectAll = () => {
    setSelectedIds(current => current.size === data?.length
      ? new Set()
      : new Set(data?.map(subscription => subscription.id) ?? []))
  }

  const handleBulkDelete = () => {
    if (!selectedIds.size) return
    if (!window.confirm(`Unsubscribe from ${selectedIds.size} selected channel${selectedIds.size === 1 ? '' : 's'}?`)) return
    unsubscribeMany.mutate([...selectedIds], { onSuccess: () => setSelectedIds(new Set()) })
  }

  // Outside the sheet, so the chosen file still arrives after it closes
  const fileInput = <input ref={inputRef} type="file" accept=".json,.txt,text/plain,application/json" className="hidden" onChange={handleImportFile} />
  const heading = (
    <div className="mb-6 flex items-center justify-between gap-3">
      <h1 className="text-2xl font-bold">Channels</h1>
      <PageMenu actions={[
        { label: 'Export JSON', icon: Download, run: () => handleExport('json') },
        { label: 'Export TXT', icon: Download, run: () => handleExport('txt') },
        { label: 'Import', icon: Upload, run: () => inputRef.current?.click() },
      ]}>
        <label className="flex min-h-11 items-center gap-3 px-2 text-sm text-neutral-300">
          <input type="checkbox" checked={replaceOnImport} onChange={(event) => setReplaceOnImport(event.target.checked)} />
          Replace existing subscriptions when importing
        </label>
      </PageMenu>
    </div>
  )

  if (isLoading) return <LoadingSpinner />
  if (!data?.length) return (
    <div className="p-6">
      {heading}
      {fileInput}
      <EmptyState icon="📡" title="No subscriptions yet"
        subtitle="Subscribe to channels to see them here." />
    </div>
  )

  return (
    <div className="p-6">
      {heading}
      {fileInput}
      <div className="mb-6 flex flex-wrap items-center gap-4 text-sm">
        <label className="inline-flex min-h-11 items-center gap-2 text-neutral-300">
          <input
            type="checkbox"
            checked={selectedIds.size > 0 && selectedIds.size === data.length}
            onChange={toggleSelectAll}
          />
          Select all ({data.length})
        </label>
        <button
          type="button"
          onClick={handleBulkDelete}
          disabled={!selectedIds.size || unsubscribeMany.isPending}
          className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-red-500/40 px-3 py-2 text-red-400 transition hover:bg-red-500/10 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Trash2 size={14} />
          Delete selected ({selectedIds.size})
        </button>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-4">
        {data.map((sub) => (
          <div key={sub.id} className="relative flex flex-col items-center gap-2 p-4 bg-neutral-900 rounded-xl group">
            <label className="absolute left-3 top-3" aria-label={`Select ${sub.channelName}`}>
              <input
                type="checkbox"
                checked={selectedIds.has(sub.id)}
                onChange={() => toggleSelection(sub.id)}
              />
            </label>
            <ChannelAvatar
              url={sub.avatarUrl}
              name={sub.channelName}
              className="h-16 w-16 cursor-pointer"
              onClick={() => navigate(`/channel?url=${encodeURIComponent(sub.channelUrl)}`)}
            />
            <p className="text-sm font-medium text-center line-clamp-2 cursor-pointer"
              onClick={() => navigate(`/channel?url=${encodeURIComponent(sub.channelUrl)}`)}>
              {sub.channelName}
            </p>
            <p className="text-xs text-neutral-500 text-center">
              {formatSubscribedAt(sub.subscribedAt)}
            </p>
            <button onClick={() => unsubscribe.mutate(sub.id)}
              className="flex min-h-11 items-center gap-1 text-xs text-neutral-500 transition-colors hover:text-red-400 md:min-h-0">
              <BellOff size={12} /> Unsubscribe
            </button>
          </div>
        ))}
      </div>
    </div>
  )
}
