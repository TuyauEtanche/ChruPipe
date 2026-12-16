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
const S1 = '11111111-2222-4333-8444-555555555555';
const S2 = '66666666-7777-4888-9999-aaaaaaaaaaaa';
test('checkBaseline: usable, missing, corrupt', () => {
  assert.equal(checkBaseline(B({ sessionId: S1 }), ID, S1).ok, true);
  assert.equal(checkBaseline(null, ID, S1).ok, false);
  assert.equal(checkBaseline({ version: 2, entries: [] }, ID, S1).ok, false);
  assert.equal(checkBaseline({ version: 1, repo: ID }, ID, S1).ok, false);
});
test('checkBaseline: repository identity must match (path, origin, root commit)', () => {
  for (const k of ['toplevel', 'originUrl', 'rootCommit']) assert.equal(checkBaseline(B({ sessionId: S1, repo: { ...ID, [k]: 'other' } }), ID, S1).ok, false, k);
  assert.equal(checkBaseline(B({ sessionId: S1 }), null, S1).ok, false);
});
test('checkBaseline: only an explicitly bound, matching session is usable (fail closed)', () => {
  assert.equal(checkBaseline(B({ sessionId: S1 }), ID, S1).ok, true);
  assert.equal(checkBaseline(B({ sessionId: S1.toUpperCase() }), ID, S1).ok, true, 'case-insensitive uuid');
  const other = checkBaseline(B({ sessionId: S1 }), ID, S2);
  assert.equal(other.ok, false);
  assert.match(other.reason, /another session/);
  assert.match(other.reason, /rebind --session/);
  const unbound = checkBaseline(B(), ID, S1);
  assert.equal(unbound.ok, false);
  assert.match(unbound.reason, /not bound/);
  assert.match(unbound.reason, /bind --session/);
  for (const sid of [null, undefined, '']) {
    assert.equal(checkBaseline(B({ sessionId: S1 }), ID, sid).ok, false, `bound baseline, missing session id ${sid}`);
    assert.equal(checkBaseline(B(), ID, sid).ok, false, `unbound baseline, missing session id ${sid}`);
  }
});
test('checkBaseline: malformed session ids fail closed, even when equal', () => {
  const bad = ['not-a-uuid', '11111111-2222-4333-8444-55555555555', '11111111-2222-9333-8444-555555555555', ' ' + S1, S1 + '\n', 'x'.repeat(36)];
  for (const m of bad) {
    const stored = checkBaseline(B({ sessionId: m }), ID, S1);
    assert.equal(stored.ok, false, `malformed stored ${JSON.stringify(m)}`);
    assert.match(stored.reason, /stored session id is not a valid UUID/);
    const supplied = checkBaseline(B({ sessionId: S1 }), ID, m);
    assert.equal(supplied.ok, false, `malformed supplied ${JSON.stringify(m)}`);
    assert.match(supplied.reason, /hook input session id is not a valid UUID/);
    assert.equal(checkBaseline(B({ sessionId: m }), ID, m).ok, false, `matching malformed ${JSON.stringify(m)}`);
  }
  for (const m of [123, {}, [S1], true]) {
    assert.equal(checkBaseline(B({ sessionId: m }), ID, S1).ok, false, `non-string stored ${JSON.stringify(m)}`);
    assert.equal(checkBaseline(B({ sessionId: S1 }), ID, m).ok, false, `non-string supplied ${JSON.stringify(m)}`);
  }
  assert.equal(checkBaseline(B({ sessionId: S1 }), ID, S1.toUpperCase()).ok, true, 'valid, case-insensitive (supplied upper)');
  assert.equal(checkBaseline(B({ sessionId: S1.toUpperCase() }), ID, S1).ok, true, 'valid, case-insensitive (stored upper)');
});
test('checkBaseline: records with and without boundAt both work', () => {
  assert.equal(checkBaseline(B({ sessionId: S1, boundAt: '2026-12-16T00:00:00.000Z' }), ID, S1).ok, true);
  assert.equal(checkBaseline(B({ sessionId: S1 }), ID, S1).ok, true);
});
