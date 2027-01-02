/** /admin/status: is the server in use, and is it keeping up. Numbers only, never who or what (#330). */
import { useQuery } from '@tanstack/react-query'
import clsx from 'clsx'
import { CheckCircle2, Clock, HelpCircle, TriangleAlert, Users } from 'lucide-react'
import { apiErrorMessage } from '../../api/client'
import SettingsCard from '../../components/settings/ui/SettingsCard'
import { inUse, statusApi, verdict, type ServerStatus } from './status'

const LOOKS = {
  fine: { Icon: CheckCircle2, colour: 'text-green-400' },
  busy: { Icon: Clock, colour: 'text-amber-400' },
  struggling: { Icon: TriangleAlert, colour: 'text-red-400' },
  unknown: { Icon: HelpCircle, colour: 'text-neutral-300' },
}

export default function StatusPage() {
  // Asked every 5 s while the page is open and in front (react-query waits while it is hidden), and never kept
  const { data, error } = useQuery({
    queryKey: ['admin', 'status'],
    queryFn: statusApi.read,
    refetchInterval: 5000,
    refetchOnWindowFocus: true,
    retry: false,
    gcTime: 0,
  })
  // After a failed ask the old numbers are not shown as if they were now
  if (error) return <p role="alert" className="text-sm text-red-400">{apiErrorMessage(error, "Couldn't read the status.")}</p>
  if (!data) return <p className="text-sm text-neutral-400">Looking…</p>
  return <Status status={data} />
}

export function Status({ status }: { status: ServerStatus }) {
  const { Icon, colour } = LOOKS[status.state]
  const line = verdict(status)
  const use = inUse(status)
  const row = (label: string, value: number) => (
    <div className="flex justify-between gap-4 text-sm">
      <span className="text-neutral-300">{label}</span>
      <span className="font-semibold tabular-nums">{value}</span>
    </div>
  )
  /** A bar of the machine; the one that gives the line at the top is marked */
  const bar = (label: string, percent: number | null, text: string, reason: ServerStatus['reason']) => {
    const marked = reason !== null && status.reason === reason
    const bad = marked && status.state === 'struggling'
    return (
      <div className="space-y-1.5">
        <div className="flex justify-between gap-4 text-sm">
          <span className="text-neutral-300">{label}</span>
          <span className="font-semibold tabular-nums">{percent === null ? 'Not available' : `${percent}% ${text}`.trim()}</span>
        </div>
        <div className="h-1.5 rounded-full bg-neutral-700" aria-hidden="true">
          <div className={clsx('h-1.5 rounded-full', bad ? 'bg-red-400' : marked ? 'bg-amber-400' : 'bg-neutral-400')}
            style={{ width: `${Math.min(percent ?? 0, 100)}%` }} />
        </div>
        {marked && (
          <p className={clsx('text-xs', bad ? 'text-red-400' : 'text-amber-400')}>
            {bad ? 'This is what slows things down.' : 'This is the busiest part.'}
          </p>
        )}
      </div>
    )
  }
  return (
    <div className="space-y-6">
      <div className="grid gap-6 md:grid-cols-2 items-start">
        <div className="space-y-6">
          <SettingsCard>
            <div className="flex items-start gap-3.5" role="status">
              <Icon size={32} className={clsx('shrink-0', colour)} aria-hidden="true" />
              <div>
                <p className={clsx('text-xl font-bold leading-tight', colour)}>{line.title}</p>
                <p className="mt-1 text-sm text-neutral-300">{line.why}</p>
              </div>
            </div>
          </SettingsCard>
          <SettingsCard title="In use now">
            <div className="flex items-start gap-3.5">
              <Users size={24} className="shrink-0 text-neutral-300" aria-hidden="true" />
              <div>
                <p className="font-semibold">{use.title}</p>
                <p className="mt-1 text-xs text-neutral-400">{use.restart}</p>
                {/* nginx takes a publisher's episode at once, so its listener drops out after two minutes */}
                {status.playingOthers === 0 && (
                  <p className="text-xs text-neutral-400">Someone streaming a podcast can be missed.</p>
                )}
              </div>
            </div>
          </SettingsCard>
          <SettingsCard title="Work going on" spacing="space-y-3">
            {row('Videos being prepared', status.preparing)}
            {row('Downloads being saved', status.saving)}
          </SettingsCard>
        </div>
        <SettingsCard title="The whole machine">
          {bar('Processor', status.processorPercent, '', 'processor')}
          {bar('Memory', status.memoryUsedPercent, 'used', 'memory')}
          {bar('Waiting for the disk', status.diskWaitPercent, 'of the time', 'disk')}
          {bar('Disk space', status.diskUsedPercent, 'used', 'space')}
          <p className="text-xs text-neutral-400">Counts everything running on it, not only StaveCast.</p>
        </SettingsCard>
      </div>
      <p className="text-xs text-neutral-400">
        Live while this page is open. It never shows who is playing or what, and nothing here is saved.
      </p>
    </div>
  )
}
