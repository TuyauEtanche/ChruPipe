#!/usr/bin/env node
// Read-only Git state in <= 10 lines. Run from inside any checkout/worktree.
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { git } from './lib/common.mjs';
import { parseStatus, parseWorktrees, formatState } from './lib/repo-state-core.mjs';

const cwd = process.cwd();
const statusText = git(['status', '--porcelain=v1', '-b'], cwd);
if (statusText === null) {
  console.log('not a git repository');
  process.exit(0);
}
const status = parseStatus(statusText);
const head = (git(['rev-parse', '--short', 'HEAD'], cwd) ?? '').trim() || '(none)';
const stashes = (git(['stash', 'list'], cwd) ?? '').split(/\r?\n/).filter(Boolean).length;
const worktrees = parseWorktrees(git(['worktree', 'list', '--porcelain'], cwd) ?? '');

// Stray *.lock files directly in this checkout's git dir and the common git dir.
const locks = [];
for (const flag of ['--absolute-git-dir', '--git-common-dir']) {
  const d = path.resolve(cwd, (git(['rev-parse', flag], cwd) ?? '').trim());
  try {
    for (const f of readdirSync(d)) if (f.endsWith('.lock')) locks.push(path.join(d, f).replace(/\\/g, '/'));
  } catch { /* unreadable: ignore */ }
}

console.log(formatState({ status, head, stashes, locks: [...new Set(locks)], worktrees }).join('\n'));
