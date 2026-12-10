// Shared helpers for scripts/*.mjs. Node standard library only.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const IS_WIN = process.platform === 'win32';

/** Quote one argument for cmd.exe / POSIX shells (arguments here are repo paths and fixed flags). */
export function q(arg) {
  const s = String(arg);
  return /^[\w@%+=:,./\\-]+$/.test(s) ? s : `"${s.replace(/"/g, '\\"')}"`;
}

/** Run a command line through the platform shell, capturing combined output. Never throws. */
export function sh(cmdline, { cwd, env, timeoutMs = 20 * 60 * 1000 } = {}) {
  const t0 = Date.now();
  const r = spawnSync(cmdline, {
    shell: true,
    cwd,
    env: { ...process.env, ...env },
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    timeout: timeoutMs,
    windowsHide: true,
  });
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  return {
    code: r.status ?? (r.error ? 127 : 1),
    out,
    stdout: r.stdout ?? '',
    ms: Date.now() - t0,
    error: r.error ? String(r.error.message ?? r.error) : null,
    timedOut: r.error?.code === 'ETIMEDOUT',
  };
}

/** Run git with optional locks disabled (read-only use). Returns trimmed stdout, or null on failure. */
export function git(args, cwd) {
  const r = spawnSync('git', args, {
    cwd,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    windowsHide: true,
  });
  if (r.status !== 0) return null;
  return r.stdout;
}

export function repoRoot(cwd = process.cwd()) {
  const out = git(['rev-parse', '--show-toplevel'], cwd);
  return out ? path.resolve(out.trim()) : null;
}

export function stripAnsi(s) {
  // eslint-disable-next-line no-control-regex
  return s.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '');
}

export function writeLog(root, name, text) {
  const dir = path.join(root, 'logs');
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  writeFileSync(file, text);
  return file;
}

export function fmtMs(ms) {
  return ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`;
}

/** Windows drive path -> WSL path (F:\a\b -> /mnt/f/a/b). */
export function toWslPath(p) {
  const m = /^([A-Za-z]):[\\/](.*)$/.exec(p);
  return m ? `/mnt/${m[1].toLowerCase()}/${m[2].replace(/\\/g, '/')}` : p.replace(/\\/g, '/');
}

export function hasWsl() {
  if (!IS_WIN) return false;
  return sh('wsl.exe -- true', { timeoutMs: 60000 }).code === 0;
}

/** Run a bash command inside WSL (default distro). */
export function wslBash(script, opts) {
  return sh(`wsl.exe -- bash -c ${q(script)}`, opts);
}

/** First version line of a tool, or null when the tool is missing. */
export function toolVersion(cmd, cwd) {
  const r = sh(cmd, { cwd, timeoutMs: 60000 });
  if (r.code !== 0) return null;
  return (r.out.split(/\r?\n/).find((l) => l.trim()) ?? '').trim();
}

export { existsSync };
