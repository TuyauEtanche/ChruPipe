// Fake repository context for the guard tests (not a test file itself: the runner globs *.test.mjs).
import { NEUTRAL_CTX } from '../lib/git-guard-core.mjs';

export const BASELINE = ['CLAUDE.md', 'deploy/chrupipe-rollback.sh', 'deploy/install-autoupdate.sh', '.github/scripts/branch-cleanup.sh', '.github/scripts/screenshots_publish.py', 'COMPARISON_TABLE.md'];
export const REQUIRED = ['scripts', 'backend', 'frontend'];
const HEAD = 'a'.repeat(40);

export function prFacts({ base = 'main', state = 'OPEN', buckets = {}, head = HEAD, drop = [] } = {}) {
  const checks = REQUIRED.filter((n) => !drop.includes(n)).map((name) => ({ name, bucket: buckets[name] ?? 'pass' }));
  return { view: { baseRefName: base, state, headRefOid: head }, checks };
}

export function ctx({ branch = 'feature/x', upstream = null, staged = [], pushDefault = null, remotePush = false, baseline = BASELINE, baselineError = null, branches = ['main', 'stable', 'feature/x', 'feature/y'], pr = undefined, files = {}, realRel } = {}) {
  return {
    ...NEUTRAL_CTX,
    state: () => ({ toplevel: '/repo', branch, upstream, staged, pushDefault, remotePush }),
    baseline: () => (baselineError ? { ok: false, reason: baselineError, paths: [] } : { ok: true, reason: '', paths: baseline }),
    isBranch: (n) => branches.includes(n),
    prFacts: () => (pr === undefined ? prFacts() : pr),
    readFile: (abs) => files[abs] ?? null,
    abs: (p) => p,
    realRel: realRel ?? NEUTRAL_CTX.rel,
  };
}
