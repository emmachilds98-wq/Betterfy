// The first card comes before Tidy's wrong-place check (review round 2, speed).
// buildReports' fileFirst leaves findMisfiled and the keeper ranking out; boot draws from
// that and finishes the reports in the worker. Background rebuilds go through the worker too.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = f => readFileSync(new URL('../web/app/' + f, import.meta.url), 'utf8');

test('buildReports can leave Tidy\'s wrong-place check for later, and says so', () => {
  const r = src('reports.js');
  assert.match(r, /function buildReports\(lib, cfg, tags, \{ fileFirst = false \} = \{\}\)/);
  assert.match(r, /\(fileFirst \? \[\] : findMisfiled\(/);
  assert.match(r, /if \(fileFirst\) \{ x\.keeper = x\.placements\[0\]\?\.playlistId; continue; \}/);
  assert.match(r, /partial: fileFirst \};/);
});

test('boot draws File from the quick build, then finishes the reports in the worker', () => {
  const b = src('boot.js');
  assert.match(b, /R = buildReports\(LIB, CFG, TAGS, \{ fileFirst: true \}\);/);
  const paint = b.indexOf('view = ROUTER.start(); S.inboxAt = 0; render();');
  const finish = b.indexOf('if (R.partial) refreshReports();');
  assert.ok(paint > 0 && finish > paint, 'the worker build starts after the first paint');
});

test('tag fills, tag corrections and the All Songs refresh rebuild in the worker, not on the page', () => {
  for (const f of ['sync-tags.js', 'tagfix.js', 'shuffle-engine.js'])
    assert.doesNotMatch(src(f), /R = buildReports\(LIB, CFG, TAGS\)/, f);
  assert.equal((src('tagfix.js').match(/await refreshReports\(\);/g) ?? []).length, 2);
});
