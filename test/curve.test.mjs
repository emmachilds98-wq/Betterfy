// BUILD-8 A3: the learning curve. Top-1 with sound as 25/50/75/100% of the
// heard tracks are kept, same held-out tracks, so the slope at the top says
// whether more listening or a better ear is the lever.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shapedLibrary } from './fixtures/shaped-library.mjs';
import { soundWithTempo, shapedHome } from './fixtures/tempo-sound.mjs';
import { audioOptions } from '../core/validate/loo.mjs';
import { learningCurve, curveLine, thinAudio, shareBucket, CURVE_SHARES } from '../core/validate/curve.mjs';

test('each share keeps every track of the share below it, the same way every run', () => {
  const index = new Map(Array.from({ length: 2000 }, (_, i) => ['t' + i, {}]));
  let prev = null;
  for (const share of CURVE_SHARES) {
    const kept = new Set(thinAudio({ index }, share).index.keys());
    assert.ok(Math.abs(kept.size / 2000 - share) < 0.05, `${share}: ${kept.size}`);
    if (prev) for (const id of prev) assert.ok(kept.has(id));
    prev = kept;
  }
  assert.equal(shareBucket('abc'), shareBucket('abc'));
  assert.equal(thinAudio(null, 0.5), null);
});

test('nothing heard: no curve, and the line says why', () => {
  const lib = shapedLibrary({ seed: 11 });
  const c = learningCurve(lib, { audio: null, targets: new Set(lib.targets) });
  assert.equal(c.lever, null);
  assert.match(curveLine(c), /Learning curve: nothing heard yet/);
  assert.equal(curveLine(null), null);
});

test('on fabricated sound, more heard tracks place better, and the slope is read off the top half', { timeout: 300000 }, () => {
  const lib = shapedLibrary({ seed: 11 });
  const records = soundWithTempo(lib, shapedHome(lib));
  const audio = { records, learn: false };
  const c = learningCurve(lib, { audio, targets: new Set(lib.targets), genreGraph: true, limit: 300 });
  assert.equal(c.points.length, 4);
  assert.equal(c.heard, audioOptions(audio).index.size);
  const [q, h, , all] = c.points;
  assert.ok(q.heard < h.heard && h.heard < all.heard);
  assert.ok(all.top1 >= q.top1, JSON.stringify(c.points));
  const want = +(((all.top1 - h.top1) * 100) / (all.heard - h.heard) * 100).toFixed(2);
  assert.equal(c.perHundred, want);
  assert.ok(['hear-more', 'small', 'flat'].includes(c.lever));
  console.log('A3 fixture:', curveLine(c));
  assert.match(curveLine(c), /^Learning curve: 25% heard \d+%, 50% heard \d+%, 75% heard \d+%, 100% heard \d+% \(top-1 with sound, \d+ tracks\)\. Another 100 heard tracks would add about -?[\d.]+ points: /);
});

test('the line names the lever', () => {
  const pts = [0.25, 0.5, 0.75, 1].map((share, i) => ({ share, heard: 100 * (i + 1), top1: 0.5 + i * 0.02, top3: 0.8 }));
  assert.match(curveLine({ points: pts, scored: 300, perHundred: 2, lever: 'hear-more' }), /about 2\.0 points: hearing more is the lever$/);
  assert.match(curveLine({ points: pts, scored: 300, perHundred: 0.01, lever: 'flat' }), /about 0 points: hearing more will not move it/);
  assert.match(curveLine({ points: pts, scored: 300, perHundred: 0.5, lever: 'small' }), /helps a little$/);
});
