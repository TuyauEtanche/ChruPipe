/** The automatic test results the server keeps in the development copy (features/devtests) */
import { api } from '../../api/client'

export interface TestResult {
  name: string
  project: string
  status: string
  reason: string
  screenshot?: number | null
}

export interface RunSummary {
  id: string
  version: string
  commit: string
  /** "short", "full" or empty */
  set: string
  start: string
  end: string
  counts: Record<string, number>
}

export interface Run {
  id: string
  result: Omit<RunSummary, 'id' | 'counts'> & { tests: TestResult[] }
}

export const runsApi = {
  list: () => api.get<RunSummary[]>('/dev-tests/runs').then(r => r.data),
  get: (id: string) => api.get<Run>(`/dev-tests/runs/${encodeURIComponent(id)}`).then(r => r.data),
  screenshotUrl: (id: string, n: number) => `/api/dev-tests/runs/${encodeURIComponent(id)}/screenshots/${n}`,
}

export interface Served { version: string; build: string }

/** What Dev serves now; the open page may be older */
export async function servedBuild(fallback: Served): Promise<Served> {
  try {
    const response = await fetch('/version.json', { cache: 'no-store' })
    const body = await response.json() as { version?: unknown; build?: unknown }
    if (typeof body.version !== 'string' || !body.version) return fallback
    return { version: body.version, build: typeof body.build === 'string' ? body.build : '' }
  } catch {
    return fallback
  }
}

/** Merges that change only tests or docs keep the version, so the commit counts too */
export function tested(run: { version: string; commit: string }, served: Served): boolean {
  return run.version === served.version && (!served.build || run.commit.startsWith(served.build))
}
