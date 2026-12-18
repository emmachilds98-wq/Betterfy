// Followed playlists as a light taste signal (core/personal/followed.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyFollowed, validFollowed, followedPlan, artistsOf, followedWeights, followedSummary,
         FOLLOWED_WEIGHT } from '../core/personal/followed.mjs';

test('plan: only changed versions are read, at most the cap, and unfollowed ones are dropped', () => {
  const stored = { v: 1, at: 1, lists: { a: { snapshot_id: 's1', artists: [] }, gone: { snapshot_id: 'x', artists: [] } } };
  const index = [{ id: 'a', snapshot_id: 's1' }, { id: 'b', snapshot_id: 's2' }, { id: 'c', snapshot_id: null }, { id: 'd' }];
  const { read, drop } = followedPlan(index, stored, { max: 3 });
  assert.deepEqual(read.map(p => p.id), ['b', 'c']);
  assert.deepEqual(drop, ['gone']);
});

test('artists come from the first artist of each item; bad items are skipped', () => {
  assert.deepEqual(artistsOf([{ item: { artists: [{ name: 'A' }, { name: 'B' }] } }, { track: { artists: [{ name: 'C' }] } }, {}, null]), ['A', 'C']);
  assert.deepEqual(artistsOf(undefined), []);
});

test('weights: scaled so the most frequent artist weighs half the library floor', () => {
  const w = followedWeights({ v: 1, at: 1, lists: { p: { artists: ['A', 'A', 'B'] }, q: { artists: ['A', 'B', 'C', 'A'] } } });
  assert.equal(w.get('A'), FOLLOWED_WEIGHT);
  assert.equal(w.get('B'), FOLLOWED_WEIGHT / 2);
  assert.equal(w.get('C'), FOLLOWED_WEIGHT / 4);
  assert.equal(followedWeights(null).size, 0);
});

test('summary, and a stored value that is not ours', () => {
  assert.deepEqual(followedSummary({ v: 1, lists: { p: { artists: ['A', 'B'] } } }), { lists: 1, tracks: 2 });
  assert.deepEqual(validFollowed({ v: 7 }), emptyFollowed());
});

test('Settings › Your data names it only once something was read', async () => {
  const { followedLineHTML } = await import('../web/screens/sources.mjs');
  assert.equal(followedLineHTML(null), '');
  assert.match(followedLineHTML({ lists: 3, tracks: 240 }), /3 read \(240 tracks\).*never changes them/);
});
