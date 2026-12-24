import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const dir = join(root, '.github', 'ISSUE_TEMPLATE');
const conventions = readFileSync(join(root, 'docs', 'ISSUE_CONVENTIONS.md'), 'utf8');
const templates = readdirSync(dir).filter((f) => f.endsWith('.yml'));

function labelsOf(file) {
  const line = readFileSync(join(dir, file), 'utf8').split(/\r?\n/).find((l) => l.startsWith('labels:'));
  assert.ok(line, `${file} has no labels: line`);
  return [...line.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
}

test('there are bug, feature and task templates', () => {
  for (const f of ['bug_report.yml', 'feature_request.yml', 'task.yml']) assert.ok(templates.includes(f), f);
});

for (const file of templates) {
  test(`${file}: exactly one type: label`, () => {
    assert.equal(labelsOf(file).filter((l) => l.startsWith('type: ')).length, 1);
  });
  test(`${file}: every label is listed in docs/ISSUE_CONVENTIONS.md`, () => {
    for (const label of labelsOf(file)) assert.ok(conventions.includes('`' + label + '`'), `${label} missing`);
  });
}
