import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

// Runs the real hook script. Only cases that do not depend on the working tree or the local baseline.
const run = (tool_name, tool_input, extra = {}) => {
  const r = spawnSync(process.execPath, ['scripts/git-guard.mjs'], { input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name, tool_input, cwd: process.cwd(), ...extra }), encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : null;
};

test('push to main/stable is denied through the hook', () => {
  assert.equal(run('Bash', { command: 'git push origin main' }).permissionDecision, 'deny');
  assert.equal(run('PowerShell', { command: 'git push origin HEAD:stable' }).permissionDecision, 'deny');
  assert.equal(run('Bash', { command: 'git push --force origin feature/x' }).permissionDecision, 'deny');
});
test('edit tools: secrets denied, CI/deploy/guard files ask, source has no opinion', () => {
  assert.equal(run('Write', { file_path: `${process.cwd()}/.env`, content: 'x' }).permissionDecision, 'deny');
  assert.equal(run('Edit', { file_path: `${process.cwd()}/.github/workflows/build_check.yml`, old_string: 'a', new_string: 'b' }).permissionDecision, 'ask');
  assert.equal(run('Edit', { file_path: `${process.cwd()}/scripts/lib/git-guard-core.mjs`, old_string: 'a', new_string: 'b' }).permissionDecision, 'ask');
  assert.equal(run('Edit', { file_path: `${process.cwd()}/frontend/src/a.ts`, old_string: 'a', new_string: 'b' }), null);
});
test('discard and broad staging ask through the hook', () => {
  for (const c of ['git restore .', 'git checkout -- .', 'git switch --discard-changes x', 'git pull --rebase', 'git add -A', 'git commit -a -m x']) assert.equal(run('Bash', { command: c }).permissionDecision, 'ask', c);
});
test('unknown tools, non-JSON input and an unreadable repository never silently allow a push', () => {
  assert.equal(run('Read', { file_path: 'x' }), null);
  assert.equal(spawnSync(process.execPath, ['scripts/git-guard.mjs'], { input: 'not json', encoding: 'utf8' }).stdout, '');
  assert.equal(run('Bash', { command: 'git push origin feature/x' }, { cwd: process.platform === 'win32' ? 'Z:\\does\\not\\exist' : '/does/not/exist' }).permissionDecision, 'ask');
});
