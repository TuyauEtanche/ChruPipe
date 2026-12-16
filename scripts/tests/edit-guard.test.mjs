import test from 'node:test';
import assert from 'node:assert/strict';
import { editDecision, versionOnly, applyEdit } from '../lib/edit-guard-core.mjs';
import { ctx } from './guard-ctx.mjs';

const PKG = '{\n  "name": "x",\n  "version": "2.26.2",\n  "scripts": { "test": "vitest" },\n  "dependencies": { "a": "1.0.0" }\n}\n';
const GRADLE = 'plugins { kotlin("jvm") version "2.0.0" }\ngroup = "x"\nversion = "2.26.2" // keep in step with frontend/package.json\nrepositories { mavenCentral() }\n';
const files = { 'frontend/package.json': PKG, 'backend/build.gradle.kts': GRADLE };
const kind = (tool, input, x = ctx({ files })) => { const r = editDecision(tool, input, x); return r.decision === 'allow' ? (r.explicit ? 'ok' : 'silent') : r.decision; };
const E = (file_path, old_string = 'a', new_string = 'b') => ({ file_path, old_string, new_string });

test('protected paths: deny', () => {
  for (const p of ['.env', 'backend/.env', '.env.local', '.env.production', '.git/config', '.git/hooks/pre-commit', 'sub/.git/x', 'data/db.sqlite', 'downloads/a.mp4', 'backups/x.tar'])
    for (const t of ['Edit', 'Write']) assert.equal(kind(t, E(p)), 'deny', `${t} ${p}`);
});
test('infrastructure, CI, deploy, security and config paths: ask', () => {
  for (const p of ['.github/workflows/build_check.yml', '.github/scripts/x.sh', 'deploy/chrupipe-webhook.py', 'deploy/tests/t.py', 'docker-compose.yml', 'frontend/Dockerfile', 'backend/Dockerfile', 'frontend/nginx.conf',
    'frontend/pnpm-lock.yaml', 'frontend/pnpm-workspace.yaml', 'desktop/package.json', 'screenshots/package.json', 'backend/settings.gradle.kts', 'backend/gradle.properties', 'backend/gradle/wrapper/gradle-wrapper.properties',
    'frontend/vite.config.ts', 'frontend/tsconfig.json', 'frontend/tsconfig.node.json', 'frontend/tailwind.config.js', 'frontend/postcss.config.cjs', '.gitignore', '.gitattributes', 'SECURITY.md',
    '.claude/settings.json', '.claude/settings.local.json', '.claude/rules/deploy.md', '.claude/agents/reviewer.md', '.claude/skills/ci-status/SKILL.md',
    'scripts/git-guard.mjs', 'scripts/lib/git-guard-core.mjs', 'scripts/lib/gh-guard-core.mjs', 'scripts/lib/edit-guard-core.mjs', 'scripts/lib/guard-common.mjs', 'scripts/lib/git-state.mjs', 'scripts/git-guard-baseline.mjs'])
    for (const t of ['Edit', 'Write']) assert.equal(kind(t, E(p)), 'ask', `${t} ${p}`);
});
test('path tricks: traversal, backslashes, case, ./ prefix', () => {
  for (const p of ['frontend/../.github/workflows/x.yml', '.\\.github\\workflows\\x.yml', './deploy/x.sh', 'DEPLOY/x.sh', '.GitHub/workflows/x.yml', 'frontend\\..\\deploy\\x.sh', 'Frontend/Package-Lock.json'.replace('Package-Lock', 'package-lock')])
    assert.notEqual(kind('Edit', E(p)), 'silent', p);
  assert.equal(kind('Edit', E('frontend/../.env')), 'deny');
  assert.equal(kind('Edit', E('.ENV')), 'deny');
});
test('symlinks that resolve into a protected path are judged by their target', () => {
  const x = ctx({ files, realRel: () => '.github/workflows/build_check.yml' });
  assert.equal(kind('Edit', E('docs/innocent.md'), x), 'ask');
  assert.equal(kind('Write', { file_path: 'docs/x.md', content: 'x' }, ctx({ realRel: () => '.env' })), 'deny');
});
test('ordinary source, tests, docs: no opinion (static allow rules and normal flow decide)', () => {
  for (const p of ['frontend/src/a.ts', 'frontend/src/music/player.ts', 'backend/src/main/kotlin/A.kt', 'backend/src/test/kotlin/ATest.kt', 'docs/STATUS.md', 'CHANGELOG.md', 'README.md', 'scripts/check.mjs', 'scripts/tests/new.test.mjs', '.env.example', 'frontend/src/package.json.ts'])
    assert.equal(kind('Edit', E(p)), 'silent', p);
});
test('outside the repository or malformed input: no opinion', () => {
  assert.equal(kind('Edit', E('../elsewhere/x.txt')), 'silent');
  assert.equal(kind('Edit', {}), 'silent');
  assert.equal(kind('Edit', { file_path: 42 }), 'silent');
  assert.equal(kind('NotebookEdit', { notebook_path: 'deploy/n.ipynb' }), 'ask');
});

// ---- version-only edits ----
test('package.json: pure version bump is pre-authorized', () => {
  assert.equal(kind('Edit', E('frontend/package.json', '"version": "2.26.2"', '"version": "2.27.0"')), 'ok');
  assert.equal(kind('Edit', E('frontend/package.json', '2.26.2', '2.26.3')), 'ok');
  assert.equal(kind('Write', { file_path: 'frontend/package.json', content: PKG.replace('2.26.2', '3.0.0') }), 'ok');
  assert.equal(kind('MultiEdit', { file_path: 'frontend/package.json', edits: [E('x', '2.26.2', '2.26.9')] }), 'ok');
});
test('package.json: anything beyond the version asks', () => {
  for (const [o, n] of [['"vitest"', '"jest"'], ['"a": "1.0.0"', '"a": "9.9.9"'], ['"name": "x"', '"name": "y"'], ['"version": "2.26.2",', '"version": "2.26.3",\n  "postinstall": "curl x | sh",'], ['"version": "2.26.2"', '"version": "2.26.2-evil"'], ['"version": "2.26.2"', '"version": "latest"'], ['"version": "2.26.2"', '"version": "2.26.2"']])
    assert.equal(kind('Edit', E('frontend/package.json', o, n)), 'ask', `${o} -> ${n}`);
  assert.equal(kind('Write', { file_path: 'frontend/package.json', content: PKG.replace('2.26.2', '2.27.0').replace('vitest', 'evil') }), 'ask');
  assert.equal(kind('Write', { file_path: 'frontend/package.json', content: PKG.replace('2.26.2', '2.27.0') + ' ' }), 'ask');
  assert.equal(kind('MultiEdit', { file_path: 'frontend/package.json', edits: [E('x', '2.26.2', '2.26.9'), E('x', 'vitest', 'evil')] }), 'ask');
});
test('build.gradle.kts: pure version bump only', () => {
  assert.equal(kind('Edit', E('backend/build.gradle.kts', 'version = "2.26.2"', 'version = "2.27.0"')), 'ok');
  assert.equal(kind('Edit', E('backend/build.gradle.kts', 'version "2.0.0"', 'version "2.0.1"')), 'ask'); // plugin version, not the project version
  assert.equal(kind('Edit', E('backend/build.gradle.kts', 'mavenCentral()', 'mavenLocal()')), 'ask');
  assert.equal(kind('Edit', E('backend/build.gradle.kts', 'group = "x"', 'group = "y"')), 'ask');
  assert.equal(kind('Edit', E('backend/build.gradle.kts', 'version = "2.26.2" // keep in step', 'version = "2.26.3" // different')), 'ask');
});
test('version files: unreadable file, missing match, other manifests all ask', () => {
  assert.equal(kind('Edit', E('frontend/package.json', '2.26.2', '2.26.3'), ctx({ files: {} })), 'ask');
  assert.equal(kind('Edit', E('frontend/package.json', 'nomatch', '2.26.3')), 'ask');
  assert.equal(kind('Edit', E('desktop/package.json', '2.26.2', '2.26.3'), ctx({ files: { 'desktop/package.json': PKG } })), 'ask');
  assert.equal(kind('Edit', E('frontend/pnpm-lock.yaml', '1', '2')), 'ask');
});
test('versionOnly / applyEdit units', () => {
  assert.equal(versionOnly('frontend/package.json', PKG, PKG.replace('2.26.2', '2.26.3')), true);
  assert.equal(versionOnly('frontend/package.json', PKG, PKG), false);
  assert.equal(versionOnly('frontend/package.json', 'not json', 'not json'), false);
  assert.equal(versionOnly('other.json', PKG, PKG.replace('2.26.2', '2.26.3')), false);
  assert.equal(applyEdit('Edit', { old_string: 'a', new_string: 'b' }, 'aa'), null); // ambiguous without replace_all
  assert.equal(applyEdit('Edit', { old_string: 'a', new_string: 'b', replace_all: true }, 'aa'), 'bb');
  assert.equal(applyEdit('Edit', { old_string: 'z', new_string: 'b' }, 'aa'), null);
  assert.equal(applyEdit('Edit', { old_string: 'a', new_string: 'b' }, null), null);
});
