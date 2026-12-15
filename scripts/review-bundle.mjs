#!/usr/bin/env node
// Writes review/<timestamp>/ for an independent reviewer: diff vs base, SHA-256 of changed files,
// repo state, tool versions, last check summary. Usage: node scripts/review-bundle.mjs [--base <ref>]
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { git, repoRoot, sh, toolVersion, IS_WIN, hasWsl, wslBash } from './lib/common.mjs';
import { parseNameStatus } from './lib/check-core.mjs';

const argv = process.argv.slice(2);
const base = argv.includes('--base') ? argv[argv.indexOf('--base') + 1] : 'origin/test';
const root = repoRoot();
if (!root) { console.error('not inside a git repository'); process.exit(2); }
if (git(['rev-parse', '--verify', '--quiet', base], root) === null) {
  console.error(`base ref not found: ${base}`);
  process.exit(2);
}
const mb = git(['merge-base', 'HEAD', base], root)?.trim() || base;
const ts = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z').replace('T', '-');
const dir = path.join(root, 'review', ts);
mkdirSync(dir, { recursive: true });

const tracked = git(['diff', '--name-status', '--no-renames', mb], root) ?? '';
const untracked = (git(['ls-files', '--others', '--exclude-standard'], root) ?? '').split(/\r?\n/).filter(Boolean);
const changes = parseNameStatus(tracked, untracked);

// diff.patch: tracked changes + untracked files as additions (read-only, no index changes)
let patch = git(['diff', '--no-renames', mb], root) ?? '';
for (const u of untracked) {
  const r = sh(`git diff --no-index --no-renames -- ${process.platform === 'win32' ? 'NUL' : '/dev/null'} "${u}"`, { cwd: root });
  patch += r.stdout;
}
writeFileSync(path.join(dir, 'diff.patch'), patch);

const sha = changes.map((c) => {
  const f = path.join(root, c.path);
  const h = c.status === 'D' || !existsSync(f) ? '(deleted)' : createHash('sha256').update(readFileSync(f)).digest('hex');
  return `${h}  ${c.status} ${c.path}`;
});
writeFileSync(path.join(dir, 'files.sha256'), `${sha.join('\n')}\n`);

const state = sh(`node "${path.join(root, 'scripts', 'repo-state.mjs')}"`, { cwd: root }).out;
writeFileSync(path.join(dir, 'repo-state.txt'), state);

const wsl = IS_WIN && hasWsl();
const lin = (c) => (IS_WIN ? (wsl ? wslBash(c).out.trim() : null) : toolVersion(c));
const tools = [
  `node ${process.version}`,
  `pnpm ${toolVersion('pnpm --version', path.join(root, 'frontend')) ?? toolVersion('npx --no-install pnpm --version', path.join(root, 'frontend')) ?? 'missing'}`,
  `java ${(toolVersion('java -version 2>&1') ?? 'missing')}`,
  `git ${toolVersion('git --version') ?? 'missing'}`,
  `python (host) ${toolVersion('python --version') ?? 'missing'}`,
  ...['3.11', '3.12', '3.13'].map((v) => `python${v} ${lin(`python${v} --version`) || 'missing'}${IS_WIN ? ' (WSL)' : ''}`),
];
writeFileSync(path.join(dir, 'tools.txt'), `${tools.join('\n')}\n`);

const last = path.join(root, 'logs', 'check-summary.txt');
writeFileSync(path.join(dir, 'check-summary.txt'), existsSync(last) ? readFileSync(last, 'utf8') : 'no check run (run: node scripts/check.mjs)\n');

console.log(dir);
console.log(`base: ${base} (merge-base ${mb.slice(0, 7)})`);
console.log(`changed files: ${changes.length} (${untracked.length} untracked)`);
console.log(`diff.patch: ${patch.split('\n').length} lines`);
console.log(`check summary: ${existsSync(last) ? (readFileSync(last, 'utf8').split('\n').filter((l) => l.startsWith('RESULT')).pop() ?? 'see file') : 'none'}`);
console.log(state.trim().split('\n').slice(0, 7).join('\n'));
