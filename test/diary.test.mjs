// The listening diary (core/measure/diary.mjs): plays counted once, counts by
// window, the cap, and the gap flag.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyDiary, validDiary, mergePlays, playCounts, playlistCounts, topPlayed,
         notPlayedSince, diarySummary, DIARY_DAY_MS } from '../core/measure/diary.mjs';

const T0 = Date.parse('2026-12-01T12:00:00Z');
const play = (id, min, ctx) => ({ played_at: new Date(T0 + min * 60000).toISOString(),
  track: { id, name: `Song ${id}`, artists: [{ id: `a${id}`, name: `Artist ${id}` }], album: { name: 'LP' } },
  context: ctx ? { type: 'playlist', uri: `spotify:playlist:${ctx}` } : null });

test('a play is counted once, however often the same batch is read', () => {
  const batch = [play('x', 0), play('y', 4), play('x', 8)];
  let { diary, added } = mergePlays(emptyDiary(), batch);
  assert.equal(added, 3);
  ({ diary, added } = mergePlays(diary, batch));
  assert.equal(added, 0);
  ({ diary, added } = mergePlays(diary, [...batch, play('z', 12)].reverse()));
  assert.equal(added, 1);
  assert.deepEqual([...playCounts(diary)].sort(), [['x', 2], ['y', 1], ['z', 1]]);
  assert.equal(diary.newest, T0 + 12 * 60000);
  assert.equal(diary.since, T0);
});

test('the input diary is not changed, and bad items are skipped', () => {
  const d0 = emptyDiary();
  const { diary, added } = mergePlays(d0, [play('x', 0), { played_at: 'nope', track: { id: 'q' } }, { track: {} }, null]);
  assert.equal(added, 1);
  assert.equal(d0.plays.length, 0);
  assert.equal(diary.plays.length, 1);
});

test('windowed counts use play times; all-time counts survive the cap', () => {
  const items = [];
  for (let i = 0; i < 10; i++) items.push(play(i < 6 ? 'old' : 'new', i * 60 * 24));   // one a day
  const { diary } = mergePlays(emptyDiary(), items, { max: 5 });
  assert.equal(diary.plays.length, 5);
  assert.equal(playCounts(diary).get('old'), 6);               // all time, from tracks
  const since = T0 + 6 * DIARY_DAY_MS;
  assert.deepEqual([...playCounts(diary, { sinceMs: since })], [['new', 4]]);
  assert.equal(topPlayed(diary, { n: 1 })[0].id, 'old');
  assert.equal(topPlayed(diary, { sinceMs: since })[0].plays, 4);
  assert.equal(topPlayed(diary)[0].name, 'Song old');
});

test('playlist counts come from the play context', () => {
  const { diary } = mergePlays(emptyDiary(), [play('a', 0, 'P1'), play('b', 3, 'P1'), play('c', 6, 'P2'), play('d', 9)]);
  assert.deepEqual([...playlistCounts(diary)].sort(), [['P1', 2], ['P2', 1]]);
});

test('a full batch that does not reach the last kept play is marked as a gap', () => {
  let { diary } = mergePlays(emptyDiary(), [play('a', 0)]);
  const later = Array.from({ length: 50 }, (_, i) => play(`t${i}`, 1000 + i * 4));
  ({ diary } = mergePlays(diary, later));
  assert.equal(diary.gaps, 1);
  const overlap = Array.from({ length: 50 }, (_, i) => play(`u${i}`, 1196 + i * 4));
  ({ diary } = mergePlays(diary, overlap));
  assert.equal(diary.gaps, 1);
});

test('forgotten favourites, summary, and a stored value that is not a diary', () => {
  const { diary } = mergePlays(emptyDiary(), [play('a', 0), play('b', 60 * 24 * 30)]);
  assert.deepEqual(notPlayedSince(diary, ['a', 'b', 'never'], T0 + 10 * DIARY_DAY_MS), ['a', 'never']);
  assert.deepEqual(diarySummary(diary), { plays: 2, total: 2, tracks: 2, since: T0, gaps: 0 });
  assert.deepEqual(validDiary({ v: 99 }), emptyDiary());
  assert.deepEqual(validDiary(null), emptyDiary());
});

test('Settings › Your data says what the diary has counted', async () => {
  const { diaryLineHTML } = await import('../web/screens/sources.mjs');
  assert.match(diaryLineHTML(null), /nothing counted yet/);
  assert.match(diaryLineHTML({ total: 1200, tracks: 340, since: T0, gaps: 1 }), /1,200 plays of 340 songs counted since .*minimum/);
});

test('diary listening weights: none below the minimum, then the same budget shared by real plays', async () => {
  const { diaryRecentWeights } = await import('../core/measure/diary.mjs');
  let { diary } = mergePlays(emptyDiary(), Array.from({ length: 10 }, (_, i) => play('a', i * 4)));
  assert.equal(diaryRecentWeights(diary, { sinceMs: 0 }), null);
  const more = Array.from({ length: 90 }, (_, i) => play(i < 60 ? 'a' : 'b', 100 + i * 4));
  ({ diary } = mergePlays(diary, more));
  const w = diaryRecentWeights(diary, { sinceMs: 0, budget: 30 });
  assert.equal(w.plays, 100);
  assert.ok(Math.abs(w.tracks.get('a') - 21) < 1e-9);        // 70 of 100 plays
  assert.ok(Math.abs(w.artists.get('Artist b') - 9) < 1e-9);
});
