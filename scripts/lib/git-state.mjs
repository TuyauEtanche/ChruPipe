// Real repository context for scripts/git-guard.mjs: live git state, the dirty-file baseline, branch/path lookups and PR check lookups.
// The pure rules in git-guard-core.mjs only talk to the `ctx` object built here, so tests inject fakes instead.
// Every function degrades to "unknown" (null / ok:false) on error; the rules turn unknown into an approval prompt.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, openSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import os from 'node:os';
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

/** Snapshot of everything that is dirty right now, with repository identity. sessionId stays null until the owner runs `bind`. */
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

export const BIND_CMD = 'node scripts/git-guard-baseline.mjs bind --session <uuid>';
export const SESSION_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Is the stored baseline usable for this repository and session? Never repairs, replaces or binds it.
 * Fail closed: only a baseline explicitly bound to exactly this session (and a hook input that carries a session id) is usable.
 */
export function checkBaseline(baseline, identity, sessionId) {
  if (!baseline || baseline.version !== 1 || !Array.isArray(baseline.entries)) return { ok: false, reason: 'no dirty-file baseline for this repository; run `node scripts/git-guard-baseline.mjs init` before changing files' };
  const r = baseline.repo ?? {};
  if (!identity || path.resolve(String(r.toplevel ?? '')) !== identity.toplevel || r.originUrl !== identity.originUrl || r.rootCommit !== identity.rootCommit) return { ok: false, reason: 'the dirty-file baseline belongs to a different repository' };
  if (!baseline.sessionId) return { ok: false, reason: `the dirty-file baseline is not bound to a session; the owner must run \`${BIND_CMD}\` (Claude Code started with \`--session-id <uuid>\`)` };
  if (typeof baseline.sessionId !== 'string' || !SESSION_ID_RE.test(baseline.sessionId)) return { ok: false, reason: `the dirty-file baseline's stored session id is not a valid UUID; the owner must run \`${BIND_CMD}\`` };
  if (!sessionId) return { ok: false, reason: 'the hook input carries no session id, so the dirty-file baseline cannot be matched to this session' };
  if (typeof sessionId !== 'string' || !SESSION_ID_RE.test(sessionId)) return { ok: false, reason: 'the hook input session id is not a valid UUID, so the dirty-file baseline cannot be matched to this session' };
  if (String(baseline.sessionId).toLowerCase() !== String(sessionId).toLowerCase()) return { ok: false, reason: `the dirty-file baseline is bound to another session (${String(baseline.sessionId).slice(0, 8)}); the owner must run \`node scripts/git-guard-baseline.mjs rebind --session <uuid> --yes\`` };
  return { ok: true, reason: '' };
}

const sleep = (ms) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

/** Exclusive lock file next to the baseline. Never stolen automatically: a leftover lock needs the owner (see message). */
function acquireLock(lockFile, waitMs) {
  const end = Date.now() + waitMs;
  for (;;) {
    try {
      const fd = openSync(lockFile, 'wx');
      writeSync(fd, JSON.stringify({ pid: process.pid, host: os.hostname(), at: new Date().toISOString() }));
      closeSync(fd);
      return { ok: true };
    } catch (e) {
      if (e.code !== 'EEXIST') return { ok: false, reason: `cannot create lock file ${lockFile} (${e.code ?? e.message})` };
      if (Date.now() >= end) {
        let who = 'unknown owner';
        try {
          const l = JSON.parse(readFileSync(lockFile, 'utf8'));
          let alive = 'unknown';
          if (l.host === os.hostname() && Number.isInteger(l.pid)) { try { process.kill(l.pid, 0); alive = 'running'; } catch (k) { alive = k.code === 'EPERM' ? 'running' : 'not running'; } }
          who = `pid ${l.pid} on ${l.host} since ${l.at}, process ${alive}`;
        } catch { /* unreadable lock: still held */ }
        return { ok: false, reason: `the baseline is locked (${who}). Nothing was changed. If no bind/rebind is running, the owner removes the lock by hand: delete ${lockFile}` };
      }
      sleep(25);
    }
  }
}

/** Replace `file` with `text` without ever removing the original first: temp file in the same folder, flushed, then renamed over it. */
function atomicReplace(file, text) {
  const tmp = `${file}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`;
  try {
    const fd = openSync(tmp, 'wx');
    try { writeSync(fd, text); fsyncSync(fd); } finally { closeSync(fd); }
    let last;
    for (let i = 0; i < 20; i++) { // Windows: rename fails with EPERM/EBUSY while a reader holds the file; retry briefly
      try { renameSync(tmp, file); return { ok: true }; } catch (e) { last = e; if (!['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) break; sleep(25); }
    }
    return { ok: false, reason: `could not replace the baseline file (${last?.code ?? last?.message}); the original is unchanged` };
  } catch (e) {
    return { ok: false, reason: `could not write the baseline (${e.code ?? e.message}); the original is unchanged` };
  } finally {
    try { unlinkSync(tmp); } catch { /* already renamed or never created */ }
  }
}

/** init/replace: store a freshly captured baseline under the same lock and atomic replacement. init never overwrites an existing file. */
export function saveBaseline(cwd, baseline, { replace = false, lockWaitMs = 2000 } = {}) {
  const file = baselinePath(cwd);
  if (!file) return { ok: false, reason: 'not a git repository' };
  const lock = `${file}.lock`;
  const got = acquireLock(lock, lockWaitMs);
  if (!got.ok) return got;
  try {
    if (!replace && existsSync(file)) return { ok: false, reason: `baseline already exists (${file}); refusing to replace it. The owner can run: replace --yes` };
    return { ...atomicReplace(file, `${JSON.stringify(baseline, null, 2)}\n`), file };
  } finally {
    try { unlinkSync(lock); } catch { /* lock already gone */ }
  }
}

/**
 * Explicitly bind the baseline to a Claude Code session id. Only the baseline CLI calls this; the hook never does.
 *   bind:   unbound -> bound; same id again is a no-op success; a different id is refused.
 *   rebind: replaces an existing binding (caller must have checked --yes).
 * Entries, repo identity, createdAt and the format version are kept as they are. Fail closed on every error.
 */
export function bindBaseline(cwd, sessionId, { rebind = false, lockWaitMs = 2000 } = {}) {
  if (typeof sessionId !== 'string' || !SESSION_ID_RE.test(sessionId)) return { ok: false, reason: `not a valid session id (UUID expected): ${String(sessionId).slice(0, 60)}` };
  const id = sessionId.toLowerCase();
  const file = baselinePath(cwd);
  if (!file) return { ok: false, reason: 'not a git repository' };
  const lock = `${file}.lock`;
  const got = acquireLock(lock, lockWaitMs);
  if (!got.ok) return got;
  try {
    const { baseline: b, corrupt } = readBaseline(cwd); // re-read while holding the lock
    if (corrupt) return { ok: false, reason: 'the baseline file is corrupt; nothing was changed' };
    if (!b) return { ok: false, reason: 'no baseline for this repository; run `node scripts/git-guard-baseline.mjs init` first' };
    const chk = checkBaseline({ ...b, sessionId: id }, repoIdentity(cwd), id); // identity and format checks only; the id compares equal to itself
    if (!chk.ok) return { ok: false, reason: chk.reason };
    const cur = b.sessionId ? String(b.sessionId).toLowerCase() : null;
    if (cur === id) return { ok: true, changed: false, reason: `already bound to ${id}` };
    if (cur && !rebind) return { ok: false, reason: `the baseline is already bound to another session (${cur}); changing it needs: rebind --session <uuid> --yes` };
    const next = { ...b, sessionId: id, boundAt: new Date().toISOString() };
    const w = atomicReplace(file, `${JSON.stringify(next, null, 2)}\n`);
    if (!w.ok) return w;
    return { ok: true, changed: true, reason: `${cur ? `rebound from ${cur}` : 'bound'} to ${id}` };
  } finally {
    try { unlinkSync(lock); } catch { /* lock already gone */ }
  }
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
        const chk = checkBaseline(b, identity, sessionId);
        baseline = { ...chk, paths: chk.ok ? b.entries.map((e) => e.path) : [] };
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
