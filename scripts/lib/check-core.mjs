// Pure logic for scripts/check.mjs: change -> suite mapping and result classification.
// No I/O here so it can be unit-tested.

/** Known failures that do not fail the run. FeedAndDownloadsTest is a Windows path problem only. */
export const KNOWN_FAILURES = [
  { cls: 'FeedAndDownloadsTest', name: 'phones get an MP4 without subtitles', why: 'Windows path (known baseline)', platform: 'win32' },
];
/** Flaky tests: never ignored; a failure is retried once on its own. */
export const FLAKY_TESTS = [
  { cls: 'LibraryApiTest', name: 'watching again moves a video to the top' },
];
const matches = (k, f) => (f.cls ?? '').endsWith(k.cls) && (f.name ?? '').includes(k.name);
export function isKnownFailure(f, platform = process.platform) {
  return KNOWN_FAILURES.some((k) => matches(k, f) && (!k.platform || k.platform === platform));
}
export function isFlaky(f) {
  return FLAKY_TESTS.some((k) => matches(k, f));
}

// Paths that are known to have no test coverage. Anything else unmapped runs everything.
const NO_TEST = [/^docs\//, /^screenshots\//, /^e2e\//, /^desktop\//, /^\.claude\//, /\.md$/i, /^LICENSE$/, /^\.gitignore$/, /^\.gitattributes$/];
const FE_CODE = /\.(ts|tsx|js|jsx|mjs|cjs)$/;

export const ALL_SUITE_IDS = [
  'fe-test', 'fe-tsc', 'fe-build', 'be-full', 'deploy-py', 'deploy-sh', 'deploy-bashn', 'ci-cleanup', 'scripts-test',
];

/**
 * changes: [{ status: 'A'|'M'|'D'|'R'|'?'..., path }]
 * Returns { suites: Set<id>, related: string[], notes: string[] }.
 * RULE: when unsure, run more, never fewer.
 */
export function planFromChanges(changes) {
  const suites = new Set();
  const related = [];
  const notes = [];
  let podcast = false;
  let backendOther = false;
  let unmapped = false;

  for (const c of changes) {
    const p = c.path.replace(/\\/g, '/');
    if (p.startsWith('frontend/')) {
      suites.add('fe-tsc');
      const inSrc = p.startsWith('frontend/src/');
      if (inSrc && FE_CODE.test(p) && c.status !== 'D') {
        related.push(p);
      } else {
        // config, assets, deleted files, non-code under src: related-mapping is unreliable
        suites.add('fe-test');
        if (!inSrc) suites.add('fe-build');
        notes.push(`frontend: ${p} not mappable to related tests -> full frontend test`);
      }
    } else if (p.startsWith('backend/')) {
      // Only changes entirely under backend/src/test/**/podcast/** may use the podcast subset.
      if (/^backend\/src\/test\/.*\/podcast\//.test(p)) podcast = true;
      else backendOther = true;
    } else if (p.startsWith('deploy/')) {
      suites.add('deploy-py');
      suites.add('deploy-sh');
      suites.add('deploy-bashn');
    } else if (p.startsWith('.github/scripts/')) {
      suites.add('ci-cleanup');
    } else if (p.startsWith('scripts/')) {
      suites.add('scripts-test');
    } else if (NO_TEST.some((re) => re.test(p))) {
      // nothing to run
    } else {
      unmapped = true;
      notes.push(`unmapped path ${p} -> running everything`);
    }
  }

  if (unmapped) {
    for (const id of ALL_SUITE_IDS) suites.add(id);
    suites.delete('fe-related');
    related.length = 0;
    podcast = false;
  }
  if (backendOther) suites.add('be-full');
  else if (podcast) suites.add('be-podcast');
  if (suites.has('be-full')) suites.delete('be-podcast');
  if (suites.has('fe-test')) related.length = 0; // full run is a superset
  return { suites, related: [...new Set(related)], notes };
}

/** Everything `--full` runs. deploy-py expands per python version at run time. */
export function fullPlan() {
  return { suites: new Set(ALL_SUITE_IDS), related: [], notes: ['--full'] };
}

/** Parse "git diff --name-status" style lines ("M\tpath", "R100\told\tnew") plus untracked paths. */
export function parseNameStatus(text, untracked = []) {
  const out = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const parts = line.split('\t');
    const st = parts[0][0];
    if (st === 'R' || st === 'C') {
      out.push({ status: 'D', path: parts[1] }, { status: 'A', path: parts[2] });
    } else out.push({ status: st, path: parts[1] });
  }
  for (const u of untracked) if (u.trim()) out.push({ status: 'A', path: u.trim() });
  return out;
}

/** JUnit XML (Gradle) -> { tests, failures:[{cls,name}] } */
export function parseJUnit(xml) {
  let tests = 0;
  const failures = [];
  for (const m of xml.matchAll(/<testsuite\b[^>]*\btests="(\d+)"/g)) tests += Number(m[1]);
  const chunks = xml.split('<testcase ').slice(1);
  for (const ch of chunks) {
    const head = ch.slice(0, ch.indexOf('>'));
    const body = ch.slice(0, ch.includes('</testcase>') ? ch.indexOf('</testcase>') : 0);
    if (/<(failure|error)\b/.test(body)) {
      const name = /\bname="([^"]*)"/.exec(head)?.[1] ?? '?';
      const cls = /\bclassname="([^"]*)"/.exec(head)?.[1] ?? '?';
      failures.push({ cls, name: name.replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>') });
    }
  }
  return { tests, failures };
}

/**
 * Decide a backend suite's status from one Gradle run (and, if given, the single retry of a flaky test).
 * Returns { status, counts, other, known, retry }. `retry: true` means: rerun only the flaky failure(s), then
 * call again with `retried` = { exitCode, failures }.
 * Rules: any non-zero exit that the parsed test failures do not fully explain is FAIL.
 */
export function classifyBackend({ exitCode, tests, failures, output = '', platform = process.platform, retried = null }) {
  const known = failures.filter((f) => isKnownFailure(f, platform));
  const flaky = failures.filter((f) => !isKnownFailure(f, platform) && isFlaky(f));
  const other = failures.filter((f) => !isKnownFailure(f, platform) && !isFlaky(f));
  const fail = (counts) => ({ status: 'FAIL', counts, other, known, retry: false });

  // Build-level problems: a failed non-test task (compile error etc.), or the reported failure count not matching what we parsed.
  const badTask = [...output.matchAll(/Execution failed for task '([^']+)'/g)].map((m) => m[1]).find((t) => !/:test$/.test(t));
  if (badTask) return fail(`build failed in ${badTask}`);
  const rep = /(\d+) tests? completed, (\d+) failed/.exec(output);
  if (rep && Number(rep[2]) !== failures.length) return fail(`${tests} tests, gradle reports ${rep[2]} failed but ${failures.length} parsed`);
  if (exitCode !== 0 && failures.length === 0) return fail(`${tests} tests, build exited ${exitCode} with no test failures (compile error or crash)`);
  if (other.length) return fail(`${tests} tests, ${other.length} failed${known.length ? `, ${known.length} known` : ''}`);

  if (flaky.length) {
    if (!retried) return { status: 'RETRY', counts: '', other, known, retry: true, flaky };
    if (retried.exitCode !== 0 || retried.failures.length) return fail(`${tests} tests, flaky test failed again on retry: ${flaky.map((f) => f.name).join('; ')}`);
    return { status: 'PASS', counts: `${tests} tests (flaky, passed on retry)${known.length ? `, ${known.length} known failure(s)` : ''}`, other, known, retry: false, flakyPassed: true };
  }
  if (known.length) return { status: 'KNOWN', counts: `${tests} tests, ${known.length} known failure(s)`, other, known, retry: false };
  return { status: 'PASS', counts: `${tests} tests`, other, known, retry: false };
}

/**
 * Python deploy-test plan. Always runs default python3; --full also runs each existing 3.11/3.12/3.13.
 * have: { default: 'Python 3.14.4' | null, '3.11': 'Python 3.11.9' | null, ... }
 * Returns { runs: [{ id, cmd }], notRun: [{ id, reason, required }] }
 */
export function planPython(have, full) {
  const ver = (s) => /(\d+\.\d+)/.exec(s ?? '')?.[1] ?? null;
  const runs = [];
  const notRun = [];
  const dv = ver(have.default);
  if (!dv) notRun.push({ id: 'deploy-py', reason: 'python3 not found', required: true });
  else runs.push({ id: `deploy-py-${dv}`, cmd: 'python3' });
  if (full) {
    for (const v of ['3.11', '3.12', '3.13']) {
      if (!ver(have[v])) notRun.push({ id: `deploy-py-${v}`, reason: `python${v} not found${v === '3.13' ? ' (server runs 3.13)' : ''}`, required: v === '3.13' });
      else if (v !== dv) runs.push({ id: `deploy-py-${v}`, cmd: `python${v}` });
    }
  }
  return { runs, notRun };
}

/** Pull counts out of vitest / unittest / node:test output. */
export function parseCounts(text) {
  const t = text;
  let m;
  if ((m = /Tests\s+(?:(\d+) failed \| )?(\d+) passed/.exec(t))) {
    const f = /Test Files\s+(?:\d+ failed \| )?(\d+) passed/.exec(t);
    return `${m[2]} tests${f ? `, ${f[1]} files` : ''}${m[1] ? `, ${m[1]} failed` : ''}`;
  }
  if ((m = /Ran (\d+) tests? in/.exec(t))) return `${m[1]} tests`;
  if ((m = /^(?:#|ℹ) tests (\d+)/m.exec(t))) return `${m[1]} tests`;
  return '';
}

/** Failure excerpt: lines around the first failure markers, at most `max` lines. */
export function excerpt(text, max = 40) {
  const lines = text.split(/\r?\n/);
  const re = /(\bFAIL\b|FAILED|\bERROR\b|error TS\d+|AssertionError|✗|×|^not ok|\bfailed\b)/;
  const first = lines.findIndex((l) => re.test(l));
  const start = first < 0 ? Math.max(0, lines.length - max) : Math.max(0, first - 1);
  return lines.slice(start, start + max).join('\n');
}

/**
 * results: [{ id, status: PASS|FAIL|KNOWN|NOT_RUN, required?: boolean }]
 * NOT_RUN counts as a failure for required suites; it is never a pass.
 */
export function evaluate(results) {
  const failed = results.filter((r) => r.status === 'FAIL');
  const notRun = results.filter((r) => r.status === 'NOT_RUN' && r.required !== false);
  return { ok: failed.length === 0 && notRun.length === 0, failed, notRun };
}
