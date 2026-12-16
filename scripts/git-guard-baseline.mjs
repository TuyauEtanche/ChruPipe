#!/usr/bin/env node
// Dirty-file baseline for the git guard: which files were already modified or untracked before a feature started.
// Stored in .git/claude-guard-baseline.json (never committed). The guard asks before staging or committing any of them.
//   init     capture now (refuses if one exists; it never silently replaces)
//   show     print the baseline
//   verify   compare the current tree with it: baseline files changed since capture, and files that are new since
//   replace --yes   owner only: replace the baseline with the current state
import { writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { baselinePath, captureBaseline, readBaseline, parsePorcelain } from './lib/git-state.mjs';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';

const [cmd, ...flags] = process.argv.slice(2);
const cwd = process.cwd();
const file = baselinePath(cwd);
if (!file) { console.error('not a git repository'); process.exit(2); }
const sha = (p) => { try { return statSync(p).isFile() ? createHash('sha256').update(readFileSync(p)).digest('hex') : null; } catch { return null; } };

if (cmd === 'init' || cmd === 'replace') {
  if (cmd === 'init' && existsSync(file)) { console.error(`baseline already exists (${file}); refusing to replace it. The owner can run: replace --yes`); process.exit(2); }
  if (cmd === 'replace' && !flags.includes('--yes')) { console.error('replace needs --yes'); process.exit(2); }
  const b = captureBaseline(cwd, null);
  writeFileSync(file, `${JSON.stringify(b, null, 2)}\n`);
  console.log(`baseline ${cmd === 'init' ? 'captured' : 'replaced'}: ${b.entries.length} entries on ${b.repo.branch || 'detached HEAD'} @ ${b.repo.head.slice(0, 8)} (${file})`);
} else if (cmd === 'show' || cmd === 'verify') {
  const { baseline: b } = readBaseline(cwd);
  if (!b) { console.error('no baseline'); process.exit(2); }
  if (cmd === 'show') {
    console.log(`captured ${b.createdAt}, session ${b.sessionId ?? '(not bound yet)'}, ${b.repo.toplevel} @ ${b.repo.head.slice(0, 8)}`);
    for (const e of b.entries) console.log(`${e.index}${e.work} ${e.path}`);
  } else {
    const top = b.repo.toplevel;
    const now = spawnSync('git', ['status', '--porcelain=v1', '-z', '-uall'], { cwd, encoding: 'utf8', maxBuffer: 1 << 26 }).stdout;
    const known = new Map(b.entries.map((e) => [e.path, e]));
    for (const e of b.entries) if (sha(path.join(top, e.path)) !== e.sha256) console.log(`CHANGED since capture (pre-existing file, not this feature's to stage): ${e.path}`);
    for (const e of parsePorcelain(now)) if (!known.has(e.path)) console.log(`new since capture (feature work): ${e.index}${e.work} ${e.path}`);
  }
} else {
  console.error('usage: git-guard-baseline.mjs init | show | verify | replace --yes');
  process.exit(2);
}
