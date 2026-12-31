/**
 * The automatic tests' results on /dev-tests, folded away under the iPhone checks: the newest run in full, then one line for each of the
 * ten before it. Everything from the server is shown as text.
 */
import { useQuery } from '@tanstack/react-query'
import { APP_VERSION, GIT_SHA } from '../../version'
import { runsApi, servedBuild, tested, type Run, type RunSummary, type TestResult } from './runsApi'

const SHOWN = [
  { status: 'failed', title: 'Failed' },
  { status: 'known failure', title: 'Known failures' },
  { status: 'passed on retry', title: 'Passed on retry' },
  { status: 'not checked', title: 'Not checked' },
]

const when = (time: string) => {
  const date = new Date(time)
  return Number.isNaN(date.getTime()) ? time : date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

const length = (set: string) => set === 'full' ? 'full run' : set === 'short' ? 'short run' : 'run'

/** One sentence: did it pass */
export function verdict(counts: Record<string, number>): string {
  const failed = counts['failed'] ?? 0
  if (failed > 0) return failed === 1 ? '1 test failed.' : `${failed} tests failed.`
  if (!counts['passed'] && !counts['passed on retry']) return 'Nothing was checked.'
  if (counts['not checked'] || counts['known failure']) return 'Passed, apart from what is listed below.'
  return 'Everything passed.'
}

export default function TestRuns() {
  const list = useQuery({ queryKey: ['dev-test-runs'], queryFn: runsApi.list })
  const served = useQuery({ queryKey: ['dev-served-build'], queryFn: () => servedBuild({ version: APP_VERSION, build: GIT_SHA }) })
  const newest = list.data?.[0]
  const detail = useQuery({
    queryKey: ['dev-test-run', newest?.id],
    queryFn: () => runsApi.get(newest!.id),
    enabled: !!newest,
  })

  if (list.isError) return <p role="alert">Couldn't load the test results.</p>
  if (!list.data) return <p>Loading…</p>
  if (!newest) return <p>No test run yet.</p>

  const untested = !!served.data && !tested(newest, served.data)

  return (
    <details className="space-y-6">
      <summary className="cursor-pointer text-primary">
        Automatic tests: nothing for you to do. {untested ? 'Not tested yet for this version.' : verdict(newest.counts)}
      </summary>
      <section className="space-y-3" aria-label="Newest run">
        {untested && served.data && (
          <p className="rounded-lg bg-amber-500/15 px-3 py-2 text-primary">
            Not tested yet for this version ({served.data.version}{served.data.build && ` · ${served.data.build}`}).
            The newest run was for {newest.version || 'an unknown version'}{newest.commit && ` · ${newest.commit.slice(0, 7)}`}.
          </p>
        )}
        <p className="text-base font-medium text-primary">{verdict(newest.counts)}</p>
        <p className="text-neutral-400">
          Version {newest.version || 'unknown'} · {when(newest.start)} · {length(newest.set)}
        </p>
        {detail.isError && <p role="alert">Couldn't load this run.</p>}
        {detail.data && <Tests run={detail.data} />}
      </section>
      {list.data.length > 1 && <Earlier runs={list.data.slice(1, 11)} />}
    </details>
  )
}

function Tests({ run }: { run: Run }) {
  const { tests } = run.result
  const passed = tests.filter(t => t.status === 'passed')
  return (
    <>
      {SHOWN.map(({ status, title }) => {
        const found = tests.filter(t => t.status === status)
        return found.length > 0 && (
          <div key={status} className="space-y-2">
            <h3 className="font-semibold text-primary">{title} ({found.length})</h3>
            {found.map((test, i) => <Test key={i} runId={run.id} test={test} />)}
          </div>
        )
      })}
      {passed.length > 0 && (
        <details>
          <summary className="cursor-pointer text-neutral-400">Passed ({passed.length})</summary>
          <ul className="mt-2 space-y-1 text-neutral-400">
            {passed.map((test, i) => (
              <li key={i} className="break-words">
                {test.name}
                {/* A note on a passed test, such as a mark that can be removed */}
                {test.reason && <span className="block whitespace-pre-line text-xs">{test.reason}</span>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  )
}

function Test({ runId, test }: { runId: string; test: TestResult }) {
  return (
    <div className="rounded-lg bg-neutral-900 p-3 space-y-2">
      <p className="break-words text-primary">{test.name}</p>
      {test.reason && <p className="whitespace-pre-line break-words text-xs text-neutral-400">{test.reason}</p>}
      {typeof test.screenshot === 'number' && (
        <img src={runsApi.screenshotUrl(runId, test.screenshot)} alt={`Screen when "${test.name}" failed`}
          loading="lazy" className="max-h-96 rounded border border-neutral-700" />
      )}
    </div>
  )
}

function Earlier({ runs }: { runs: RunSummary[] }) {
  return (
    <section className="space-y-2">
      <h2 className="font-semibold text-primary">Earlier runs</h2>
      <ul className="space-y-1 text-neutral-400">
        {runs.map(run => (
          <li key={run.id}>{run.version || 'unknown'} · {when(run.start)} · {length(run.set)} · {verdict(run.counts)}</li>
        ))}
      </ul>
    </section>
  )
}
