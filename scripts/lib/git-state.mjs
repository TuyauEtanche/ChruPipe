// Real repository context for scripts/git-guard.mjs: live git state, the dirty-file baseline, branch/path lookups and PR check lookups.
// The pure rules in git-guard-core.mjs only talk to the `ctx` object built here, so tests inject fakes instead.
// Every function degrades to "unknown" (null / ok:false) on error; the rules turn unknown into an approval prompt.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const IS_WIN = process.platform === 'win32';
export const BASELINE_FILE = 'claude-guard-baseline.json';

function run(cmd, args, cwd) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', maxBuffer: 1 << 26, windowsHide: true, timeout: 20000 });
  return { code: r.status ?? 1, out: r.stdout ?? '' };
}
function git(args, cwd) {
  const r = run('git', ['--no-optional-locks', ...args], cwd);
  return r.code === 0 ? r.out : null;
}

/** Parse `git status --porcelain=v1 -z -uall` output into [{path, index, work, staged}]. */
export function parsePorcelain(raw) {
  const parts = raw.split('\0');
  const entries = [];
  for (let i = 0; i < parts.length; i++) {
    const l = parts[i];
    if (!l) continue;
    const x = l[0];
    const y = l[1];
    if (x === 'R' || x === 'C') i++; // next field is the original name
    entries.push({ path: l.slice(3), index: x, work: y, staged: x !== ' ' && x !== '?' });
  }
  return entries;
}

export function repoIdentity(cwd) {
  const top = git(['rev-parse', '--show-toplevel'], cwd)?.trim();
  if (!top) return null;
  const roots = git(['rev-list', '--max-parents=0', 'HEAD'], cwd)?.trim().split('\n').sort() ?? [];
  return {
    toplevel: path.resolve(top),
    originUrl: git(['config', '--get', 'remote.origin.url'], cwd)?.trim() ?? '',
    rootCommit: roots[0] ?? '',
  };
}

export function baselinePath(cwd) {
  const gd = git(['rev-parse', '--absolute-git-dir'], cwd)?.trim();
  return gd ? path.join(gd, BASELINE_FILE) : null;
}

const sha256 = (file) => { try { return statSync(file).isFile() ? createHash('sha256').update(readFileSync(file)).digest('hex') : null; } catch { return null; } };

/** Snapshot of everything that is dirty right now, with repository identity. sessionId may be null (bound by the hook on first use). */
export function captureBaseline(cwd, sessionId = null) {
  const id = repoIdentity(cwd);
  const raw = git(['status', '--porcelain=v1', '-z', '-uall'], cwd);
  if (!id || raw === null) throw new Error('not a git repository, or git status failed');
  const entries = parsePorcelain(raw).map((e) => ({ ...e, sha256: sha256(path.join(id.toplevel, e.path)) }));
  return {
    version: 1,
    createdAt: new Date().toISOString(),
    sessionId,
    repo: { ...id, head: git(['rev-parse', 'HEAD'], cwd)?.trim() ?? '', branch: git(['branch', '--show-current'], cwd)?.trim() ?? '' },
    entries,
  };
}

export function readBaseline(cwd) {
  const p = baselinePath(cwd);
  if (!p || !existsSync(p)) return { file: p, baseline: null };
  try { return { file: p, baseline: JSON.parse(readFileSync(p, 'utf8')) }; } catch { return { file: p, baseline: null, corrupt: true }; }
}

/** Is the stored baseline usable for this repository and session? Never repairs or replaces it. */
export function checkBaseline(baseline, identity, sessionId) {
  if (!baseline || baseline.version !== 1 || !Array.isArray(baseline.entries)) return { ok: false, reason: 'no dirty-file baseline for this repository; run `node scripts/git-guard-baseline.mjs init` before changing files' };
  const r = baseline.repo ?? {};
  if (!identity || path.resolve(String(r.toplevel ?? '')) !== identity.toplevel || r.originUrl !== identity.originUrl || r.rootCommit !== identity.rootCommit) return { ok: false, reason: 'the dirty-file baseline belongs to a different repository' };
  if (baseline.sessionId && sessionId && baseline.sessionId !== sessionId) return { ok: false, reason: `the dirty-file baseline was captured by another session (${String(baseline.sessionId).slice(0, 8)}); the owner must refresh it with \`node scripts/git-guard-baseline.mjs replace --yes\`` };
  return { ok: true, reason: '' };
}

/** First hook call of a session binds a session-less baseline to that session (association only; paths are never changed). */
function bindSession(file, baseline, sessionId) {
  if (!sessionId || baseline.sessionId) return baseline;
  const next = { ...baseline, sessionId, boundAt: new Date().toISOString() };
  try { writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`); } catch { /* read-only: stay unbound */ }
  return next;
}

export function liveState(cwd) {
  const top = git(['rev-parse', '--show-toplevel'], cwd)?.trim();
  if (!top) return null;
  const cached = git(['diff', '--cached', '--name-only', '-z', '--no-renames'], cwd);
  const upstream = git(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'], cwd)?.trim() || null;
  return {
    toplevel: path.resolve(top),
    branch: git(['branch', '--show-current'], cwd)?.trim() || null,
    upstream,
    staged: cached === null ? null : cached.split('\0').filter(Boolean),
    pushDefault: git(['config', '--get', 'push.default'], cwd)?.trim() || null,
    remotePush: !!git(['config', '--get-all', 'remote.origin.push'], cwd)?.trim(),
  };
}

/** The ctx object that git-guard-core.mjs rules consume. Lazy: nothing runs until a rule asks. */
export function makeContext({ cwd = process.cwd(), sessionId = null } = {}) {
  let state;
  let baseline;
  let identity;
  const st = () => (state === undefined ? (state = liveState(cwd)) : state);
  const rel = (p) => {
    const top = st()?.toplevel;
    if (!top) return null;
    const r = path.relative(top, path.resolve(cwd, p));
    if (r === '..' || r.startsWith(`..${path.sep}`) || path.isAbsolute(r)) return null;
    return r.split(path.sep).join('/');
  };
  return {
    fold: (s) => (IS_WIN ? s.toLowerCase() : s),
    state: st,
    rel,
    // Repo-relative path after resolving symlinks in the existing part of the path (null: outside the repo).
    realRel: (p) => {
      const top = st()?.toplevel;
      if (!top) return null;
      let cur = path.resolve(cwd, p);
      const rest = [];
      while (!existsSync(cur) && path.dirname(cur) !== cur) { rest.unshift(path.basename(cur)); cur = path.dirname(cur); }
      let real;
      try { real = path.join(realpathSync(cur), ...rest); } catch { return null; }
      let topReal;
      try { topReal = realpathSync(top); } catch { topReal = top; }
      const r = path.relative(topReal, real);
      if (r === '..' || r.startsWith(`..${path.sep}`) || path.isAbsolute(r)) return null;
      return r.split(path.sep).join('/');
    },
    baseline: () => {
      if (baseline === undefined) {
        identity = repoIdentity(cwd);
        const { file, baseline: b } = readBaseline(cwd);
        const bound = b && file ? bindSession(file, b, sessionId) : b;
        const chk = checkBaseline(bound, identity, sessionId);
        baseline = { ...chk, paths: chk.ok ? bound.entries.map((e) => e.path) : [] };
      }
      return baseline;
    },
    isBranch: (name) => {
      if (!/^[\w][\w./-]*$/.test(name) || name.includes('..')) return false;
      return git(['rev-parse', '--verify', '-q', `refs/heads/${name}`], cwd) !== null || git(['rev-parse', '--verify', '-q', `refs/remotes/origin/${name}`], cwd) !== null;
    },
    readFile: (abs) => { try { return readFileSync(abs, 'utf8'); } catch { return null; } },
    abs: (p) => path.resolve(cwd, p),
    // Raw PR facts for the merge rule; the rule itself decides. null = could not be read.
    prFacts: (ref) => {
      const view = run('gh', ['pr', 'view', ref, '--json', 'baseRefName,headRefOid,state'], cwd);
      const checks = run('gh', ['pr', 'checks', ref, '--json', 'name,bucket'], cwd); // exit 1/8 when failing/pending still prints JSON
      try { return { view: JSON.parse(view.out), checks: JSON.parse(checks.out) }; } catch { return null; }
    },
  };
}
