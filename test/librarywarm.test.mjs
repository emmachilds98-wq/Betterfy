// Library opens on ideas worked out earlier (review round 2, speed). The new-playlist ideas
// are kept until what they are made from changes, not until the reports object is rebuilt,
// and both slow parts are worked out in idle time after boot.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const src = f => readFileSync(new URL('../web/app/' + f, import.meta.url), 'utf8');
const jobs = src('screenjobs.js');
const fn = name => { const i = jobs.indexOf(`function ${name}(`); return jobs.slice(i, jobs.indexOf('\n}\n', i) + 3); };

function sandbox(extra = {}) {
  const s = vm.createContext({ GAPS: { status: 'ready', for: null }, engineTargets: () => ['pl1'], ...extra });
  vm.runInContext(fn('gapsKey') + 'const gapsStale = () => GAPS.status === "idle" || (GAPS.status === "ready" && GAPS.for !== gapsKey());', s);
  return s;
}
const lib = () => ({ captured_at: 't1', liked: [{ id: 'a' }], playlists: [{ id: 'pl1', tracks: [{ id: 'a' }] }] });

test('ideas stay fresh across a reports rebuild, and go stale when the library or tags change', () => {
  const s = sandbox({ LIB: lib(), TAGS: { ar1: { tags: [['house', 100]] } } });
  vm.runInContext('GAPS.for = gapsKey()', s);
  assert.equal(vm.runInContext('gapsStale()', s), false, 'nothing it is made from changed');
  vm.runInContext('TAGS.ar2 = { tags: [["techno", 90]] }', s);
  assert.equal(vm.runInContext('gapsStale()', s), true, 'a new artist with tags');
  vm.runInContext('GAPS.for = gapsKey(); LIB.playlists[0].tracks.push({ id: "b" })', s);
  assert.equal(vm.runInContext('gapsStale()', s), true, 'a track filed');
});

test('gapsKey runs with no library loaded yet', () => {
  assert.equal(typeof vm.runInContext('gapsKey()', sandbox()), 'string');
});

test('boot warms Library in idle time, and never fetches the engine for it', () => {
  assert.match(src('boot.js'), /if \(typeof idleWarm === 'function'\) idleWarm\(\);/);
  const w = fn('idleWarm');
  assert.match(w, /playlistMixes\(\)/);
  assert.match(w, /if \(globalThis\.BetterfyGaps\) gaps\(\);\s*else if \(typeof ENGINE_JS !== 'undefined' && ENGINE_JS\) ENGINE_JS\.then\(gaps/);
  assert.doesNotMatch(w, /engineLoad\(/);
});

test('a tag correction makes the ideas be worked out again', () => {
  assert.equal((src('tagfix.js').match(/GAPS\.for = null/g) ?? []).length, 2);
});
