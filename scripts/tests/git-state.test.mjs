import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePorcelain, checkBaseline } from '../lib/git-state.mjs';

test('parsePorcelain: modified, untracked, staged, renamed, spaces', () => {
  const raw = [' M a.txt', '?? new dir/b.txt', 'A  c.ts', 'R  new.ts\0old.ts'.replace('\0', '\0'), ' D gone.ts', ''].join('\0');
  const e = parsePorcelain(raw);
  assert.deepEqual(e.map((x) => x.path), ['a.txt', 'new dir/b.txt', 'c.ts', 'new.ts', 'gone.ts']);
  assert.deepEqual(e.map((x) => x.staged), [false, false, true, true, false]);
});
import path from 'node:path';
const ID = { toplevel: path.resolve('/r'), originUrl: 'u', rootCommit: 'c0' };
const B = (over = {}) => ({ version: 1, sessionId: null, repo: { ...ID }, entries: [], ...over });
test('checkBaseline: usable, missing, corrupt', () => {
  assert.equal(checkBaseline(B(), ID, 's1').ok, true);
  assert.equal(checkBaseline(null, ID, 's1').ok, false);
  assert.equal(checkBaseline({ version: 2, entries: [] }, ID, 's1').ok, false);
  assert.equal(checkBaseline({ version: 1, repo: ID }, ID, 's1').ok, false);
});
test('checkBaseline: repository identity must match (path, origin, root commit)', () => {
  for (const k of ['toplevel', 'originUrl', 'rootCommit']) assert.equal(checkBaseline(B({ repo: { ...ID, [k]: 'other' } }), ID, 's1').ok, false, k);
  assert.equal(checkBaseline(B(), null, 's1').ok, false);
});
test('checkBaseline: session association is never silently dropped', () => {
  assert.equal(checkBaseline(B({ sessionId: 's1' }), ID, 's1').ok, true);
  const r = checkBaseline(B({ sessionId: 's1' }), ID, 's2');
  assert.equal(r.ok, false);
  assert.match(r.reason, /another session/);
  assert.match(r.reason, /replace --yes/);
});
