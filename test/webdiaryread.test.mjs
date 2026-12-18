// The listening diary's recently-played read (web/app/diary.js) is spent once an hour, counted
// across reloads: reopening the page must not ask Spotify again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const SRC = readFileSync(new URL('../web/app/diary.js', import.meta.url), 'utf8');

function load(ls) {
  const calls = [];
  const sandbox = {
    LS: { getItem: k => ls.get(k) ?? null, setItem: (k, v) => ls.set(k, String(v)) },
    idb: { get: async () => null, set: async () => {} },
    sp: async path => { calls.push(path); return { items: [] }; },
    validDiary: d => d ?? {}, emptyDiary: () => ({}), mergePlays: d => ({ diary: d, added: 0 }),
    store: { touch() {} }, Date, Map,
  };
  vm.createContext(sandbox);
  vm.runInContext(SRC, sandbox);
  return { calls, sandbox };
}

test('a reload within the hour does not read recently played again', async () => {
  const ls = new Map();
  const first = load(ls);
  await vm.runInContext('diaryRefresh()', first.sandbox);
  assert.equal(first.calls.length, 1, 'the first visit reads once');
  await vm.runInContext('diaryRefresh()', first.sandbox);
  assert.equal(first.calls.length, 1, 'and not again on the same page');
  const again = load(ls);   // a reload: a fresh page, the same storage
  await vm.runInContext('diaryRefresh()', again.sandbox);
  assert.equal(again.calls.length, 0, 'the read time survived the reload');
  await vm.runInContext('diaryRefresh({ force: true })', again.sandbox);
  assert.equal(again.calls.length, 1, 'force still asks');
});

test('an hour on, it reads again', async () => {
  const ls = new Map([['bf_diary_at', String(Date.now() - 61 * 60 * 1000)]]);
  const app = load(ls);
  await vm.runInContext('diaryRefresh()', app.sandbox);
  assert.equal(app.calls.length, 1);
});
