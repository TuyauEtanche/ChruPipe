#!/usr/bin/env node
// Reports tool versions and what is missing. Installs nothing. Exit 1 if a required tool is missing.
import path from 'node:path';
import { IS_WIN, sh, hasWsl, wslBash, toolVersion } from './lib/common.mjs';

const rows = [];
const add = (name, version, required, note = '') => rows.push({ name, version, required, note });
const fe = path.resolve('frontend');

add('node', process.version, true);
add('git', toolVersion('git --version'), true);
const pnpm = toolVersion('pnpm --version', fe) ?? toolVersion('npx --no-install pnpm --version', fe);
add('pnpm', pnpm, true, pnpm && !toolVersion('pnpm --version', fe) ? 'via npx (not on PATH)' : '');
const java = toolVersion('java -version 2>&1');
const jdk = /version "(\d+)/.exec(java ?? '')?.[1];
add('java', java, true, java && jdk !== '22' ? `JDK ${jdk} found, JDK 22 required` : '');
if (java && jdk !== '22') rows.at(-1).version = null;

const gh = toolVersion('gh --version');
add('gh', gh, false);
if (gh) {
  const a = sh('gh auth status', {});
  add('gh auth', a.code === 0 ? 'logged in' : null, false, a.code === 0 ? '' : 'run: gh auth login');
}

const wsl = IS_WIN ? hasWsl() : false;
if (IS_WIN) add('wsl', wsl ? 'available' : null, false, 'needed for deploy tests on Windows');
const lin = (cmd) => (IS_WIN ? (wsl ? wslBash(cmd) : { code: 1, out: '' }) : sh(cmd, {}));
const where = IS_WIN ? ' (WSL)' : '';
for (const v of ['3.11', '3.12', '3.13']) {
  const r = lin(`python${v} --version`);
  add(`python${v}${where}`, r.code === 0 ? r.out.trim() : null, v !== '3.12', v === '3.12' ? 'optional' : '');
}
const r3 = lin('python3 --version');
add(`python3${where}`, r3.code === 0 ? r3.out.trim() : null, false, 'fallback when 3.11-3.13 are missing');
const sc = lin('command -v shellcheck >/dev/null && shellcheck --version | sed -n 2p');
add(`shellcheck${where}`, sc.code === 0 ? sc.out.trim() : null, false);

let bad = 0;
for (const r of rows) {
  const st = r.version ? 'OK     ' : r.required ? 'MISSING' : 'missing';
  if (!r.version && r.required) bad++;
  console.log(`${st} ${r.name.padEnd(20)} ${r.version ?? '-'}${r.note ? `  (${r.note})` : ''}`);
}
console.log(bad ? `${bad} required tool(s) missing` : 'all required tools present');
process.exit(bad ? 1 : 0);
