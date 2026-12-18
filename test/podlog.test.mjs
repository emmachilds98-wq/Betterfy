// The podcast diary (core/measure/podlog.mjs): minutes by the day you listened, from resume points.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { podlogEmpty, podlogMerge, podlogRank, podlogValid } from '../core/measure/podlog.mjs';

const DAY = 864e5, t0 = Date.UTC(2026, 11, 1, 12);
const show = (id, eps) => ({ id, name: 'Show ' + id, by: 'Pub', art: null, eps });
const ep = (id, at, heard, dur = 3600000) => ({ id, at, dur, heard });

test('the first look sets a starting point; nothing in it counts as listening by day', () => {
  const l = podlogMerge(podlogEmpty(), [show('a', [ep('e1', t0 - 10 * DAY, 3600000), ep('e0', t0 - 9 * DAY, 0)])], t0);
  assert.equal(l.first, t0);
  assert.deepEqual(l.days, {});
  assert.equal(l.eps.e1.b, 3600000);
  assert.equal(l.eps.e0, undefined);          // never heard: not kept
});

test('growth between looks is listening on those days, spread evenly', () => {
  let l = podlogMerge(podlogEmpty(), [show('a', [ep('e1', t0 - DAY, 600000)])], t0);
  l = podlogMerge(l, [show('a', [ep('e1', t0 - DAY, 1800000), ep('e2', t0 + DAY, 900000)])], t0 + 2 * DAY);
  const total = Object.values(l.days).reduce((n, m) => n + (m.a ?? 0), 0);
  assert.equal(total, 1200000 + 900000);       // e1 grew 20 min, e2 is new in a known show: 15 min
  assert.equal(Object.keys(l.days).length, 2);
});

test('a show seen for the first time later counts nothing it already had; a replay counts from where it restarted', () => {
  let l = podlogMerge(podlogEmpty(), [show('a', [ep('e1', t0, 3600000)])], t0);
  l = podlogMerge(l, [show('a', [ep('e1', t0, 300000)]), show('b', [ep('x1', t0, 3600000)])], t0 + DAY);
  assert.deepEqual(l.days, {});
  l = podlogMerge(l, [show('a', [ep('e1', t0, 900000)])], t0 + 2 * DAY);
  assert.equal(Object.values(l.days)[0].a, 600000);
});

test('rank: logged days in the window, plus the first look for episodes released in it', () => {
  let l = podlogMerge(podlogEmpty(), [show('a', [ep('e1', t0 - 20 * DAY, 3600000), ep('old', t0 - 500 * DAY, 3600000)]),
    show('b', [ep('x1', t0 - 2 * DAY, 600000)])], t0);
  l = podlogMerge(l, [show('b', [ep('x1', t0 - 2 * DAY, 3000000)])], t0 + DAY);
  const year = podlogRank(l, { sinceMs: t0 + DAY - 365 * DAY });
  assert.deepEqual(year.map(r => [r.show.id, r.ms, r.logged]), [['a', 3600000, 0], ['b', 3000000, 2400000]]);
  assert.equal(year[0].show.name, 'Show a');
  // a window that starts after the first look counts only what was logged
  assert.deepEqual(podlogRank(l, { sinceMs: t0 + 1 }).map(r => [r.show.id, r.ms]), [['b', 2400000]]);
  assert.deepEqual(podlogValid({ nope: 1 }), podlogEmpty());
});
