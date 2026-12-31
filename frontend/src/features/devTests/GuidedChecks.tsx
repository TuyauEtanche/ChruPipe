/** The guided iPhone checks on /dev-tests: what is due, and what was answered before */
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { copyText } from '../../utils/copyText'
import { APP_VERSION } from '../../version'
import { CHECKS } from './checks'
import {
  allResults, checksApi, dueChecks, inHomeScreenApp, rightPlace, sendWaiting, useGuided,
  type CheckResult, type ServerResult,
} from './results'

const OUTCOME = { pass: 'Passed', fail: 'Failed', skip: 'Skipped' }

export default function GuidedChecks() {
  const navigate = useNavigate()
  const local = useGuided(s => s.results)
  const current = useGuided(s => s.current)
  const server = useQuery({ queryKey: ['dev-checks'], queryFn: checksApi.list })
  const { refetch } = server

  useEffect(() => { void sendWaiting().then(() => refetch()) }, [refetch])

  const results = allResults(local, server.data ?? [])
  const due = dueChecks(CHECKS, results, APP_VERSION)
  const here = due.filter(d => rightPlace(d.check, inHomeScreenApp()))
  const elsewhere = due.filter(d => !rightPlace(d.check, inHomeScreenApp()))
  const earlier = [...results].sort((a, b) => b.end.localeCompare(a.end)).slice(0, 30)
  const waiting = local.filter(r => !r.sent && !r.refused).length
  const refused = new Set(local.filter(r => r.refused).map(r => r.id))

  return (
    <div className="space-y-6">
      <section className="space-y-2" aria-label="iPhone checks">
        <h2 className="text-lg font-semibold text-primary">iPhone checks ({here.length} due)</h2>
        {here.length === 0 && <p>Nothing to check here.</p>}
        {here.map(({ check, reported, skipped }) => (
          <div key={check.id} className="flex items-center gap-3 rounded-lg bg-neutral-900 p-3">
            <div className="min-w-0 flex-1">
              <p className="text-primary">{check.title}</p>
              <p className="text-xs text-neutral-400">
                {[reported && 'Reported', skipped && 'Skipped', current?.checkId === check.id && 'In progress']
                  .filter(Boolean).join(' · ')}
              </p>
            </div>
            <button type="button" className="rounded-full bg-red-600 px-4 py-2 font-medium text-white"
              onClick={() => {
                useGuided.getState().start(check.id)
                if (check.open) navigate(check.open)
              }}>Start</button>
          </div>
        ))}
        {elsewhere.map(({ check }) => (
          <p key={check.id} className="text-neutral-400">
            {check.title}: open this page in {check.where === 'safari' ? 'Safari' : 'the Home Screen app'}.
          </p>
        ))}
      </section>
      {(earlier.length > 0 || waiting > 0 || refused.size > 0) && (
        <section className="space-y-2">
          <h2 className="font-semibold text-primary">Earlier answers</h2>
          {waiting > 0 && <p>{waiting} not sent yet.</p>}
          {earlier.map(result => <Answer key={result.id} result={result} refused={refused.has(result.id)} />)}
        </section>
      )}
    </div>
  )
}

function Answer({ result, refused }: { result: CheckResult | ServerResult; refused: boolean }) {
  const [log, setLog] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const title = CHECKS.find(c => c.id === result.checkId)?.title ?? result.checkId
  const canShow = 'serverId' in result || !!result.log

  async function show() {
    try {
      setLog('serverId' in result ? await checksApi.log(result.serverId) : result.log ?? '')
    } catch {
      setLog("Couldn't load the log.")
    }
  }

  return (
    <div className="space-y-1 rounded-lg bg-neutral-900 p-3">
      <p className="break-words text-primary">{OUTCOME[result.outcome] ?? result.outcome}: {title}</p>
      <p className="text-xs text-neutral-400">{result.version} · {result.homeScreen ? 'Home Screen app' : 'browser'}</p>
      {refused && <p className="text-amber-500">Not accepted by the server. It is still saved here.</p>}
      {result.note && <p className="whitespace-pre-line break-words">{result.note}</p>}
      {canShow && log === null && <button type="button" className="text-red-400 underline" onClick={() => void show()}>Show log</button>}
      {log !== null && (
        <>
          <button type="button" className="text-red-400 underline"
            onClick={() => void copyText(log).then(setCopied)}>{copied ? 'Copied' : 'Copy log'}</button>
          <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all text-xs text-neutral-400">{log}</pre>
        </>
      )}
    </div>
  )
}
