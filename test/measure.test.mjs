import { test } from 'node:test';
import assert from 'node:assert/strict';
import { measureHistory, measureLines, QUEUE_HEAD, MIN_N, HEAD_GAP, HIT_WINDOW } from '../core/measure/history.mjs';

const t0 = Date.parse('2026-11-01T00:00:00Z');
let tick = 0;
const at = () => new Date(t0 + 1000 * tick++).toISOString();
const filing = (o = {}) => ({ at: at(), op: 'add', playlistId: 'p1', trackIds: ['t' + tick], reason: 'filed from inbox', ...o });

test('empty, null and malformed logs give nulls, not NaN', () => {
  for (const l of [[], null, undefined, [{}, null, { op: 'add' }]]) {
    const m = measureHistory(l);
    assert.equal(m.queue.gap, null); assert.equal(m.batch.precision, null);
    assert.equal(m.tidy.sure.rate, null); assert.equal(m.discover.rate, null);
  }
});

const skip = (o = {}) => ({ at: at(), op: 'skip', trackIds: ['k' + tick], reason: 'skipped from inbox', ...o });

test('queue decisions are single-card filings and skips that recorded a position', () => {
  const log = [
    ...Array.from({ length: 6 }, (_, i) => filing({ queuePos: i, deck: 200 })),
    skip({ queuePos: 2, deck: 200 }),
    ...Array.from({ length: 2 }, () => filing({ queuePos: QUEUE_HEAD, deck: 200 })),
    skip({ queuePos: 30 }), skip({ queuePos: 31 }),
    filing(), // pre-queuePos entry: excluded
    { at: at(), op: 'add', playlistId: 'p', trackIds: ['x'], reason: 'moved from A', group: 'g' }, // not a filing
  ];
  const m = measureHistory(log);
  assert.equal(m.queue.n, 11);
  assert.deepEqual([m.queue.head.n, m.queue.head.skips], [7, 1]);
  assert.deepEqual([m.queue.tail.n, m.queue.tail.skips], [4, 2]);
  assert.ok(Math.abs(m.queue.gap - (0.5 - 1 / 7)) < 1e-9); assert.ok(m.queue.beatsTail);
});

test('batch precision: undone (undoneAt or undo entry) and later removal both count', () => {
  const a = filing({ band: 'sure', trackIds: ['a'] }), b = filing({ band: 'sure', trackIds: ['b'], undoneAt: 'x' });
  const c = filing({ band: 'sure', trackIds: ['c'] }), d = filing({ band: 'sure', trackIds: ['d'] });
  const e = filing({ band: 'likely', trackIds: ['e'] });
  const log = [a, b, c, d, e,
    { at: at(), op: 'undo', of: a.at },
    { at: at(), op: 'remove', playlistId: 'p1', trackIds: ['c'], reason: 'moved to Z', group: 'gg' },
    { at: at(), op: 'remove', playlistId: 'other', trackIds: ['d'] }]; // other playlist: not a reversal
  const m = measureHistory(log);
  assert.equal(m.batch.n, 4); assert.equal(m.batch.back, 3);
  assert.equal(m.batch.movedShare, 0.75); assert.equal(m.batch.precision, 0.25);
});

test('a removal before the filing does not count against it', () => {
  const rm = { at: at(), op: 'remove', playlistId: 'p1', trackIds: ['a'] };
  const f = filing({ band: 'sure', trackIds: ['a'] });
  assert.equal(measureHistory([rm, f]).batch.back, 0);
});

test('log order does not matter', () => {
  const f = filing({ band: 'sure', trackIds: ['a'] });
  const rm = { at: at(), op: 'remove', playlistId: 'p1', trackIds: ['a'] };
  assert.equal(measureHistory([rm, f]).batch.back, 1);
});

test('tidy acceptance per tier; a grouped move undone as a whole is not kept', () => {
  const mv = (tier, extra = {}) => {
    const group = 'g' + tick;
    return [
      { at: at(), op: 'add', playlistId: 'B', trackIds: ['t'], reason: 'moved from A', group, ...extra },
      { at: at(), op: 'remove', playlistId: 'A', trackIds: ['t'], group, move: { trackId: 't', from: 'A', to: 'B', tier }, ...extra },
    ];
  };
  const log = [...mv('sure'), ...mv('sure'), ...mv('sure', { undoneAt: 'z' }), ...mv('likely'), ...mv(undefined),
    ...mv('bogus')];
  const m = measureHistory(log);
  assert.deepEqual([m.tidy.sure.n, m.tidy.sure.kept], [3, 2]);
  assert.ok(Math.abs(m.tidy.sure.rate - 2 / 3) < 1e-9);
  assert.equal(m.tidy.likely.rate, 1); assert.equal(m.tidy.unsure.n, 0);
});

test('discover keep rate covers adds and likes from discovery, minus undone', () => {
  const log = [
    filing({ reason: 'added from discovery' }), filing({ reason: 'added from discovery', undoneAt: 'x' }),
    { at: at(), op: 'add-liked', trackIds: ['l'], reason: 'from discovery' },
    filing(), // a plain filing is not discovery
  ];
  const m = measureHistory(log);
  assert.equal(m.discover.n, 3); assert.equal(m.discover.kept, 2);
});

test('lines say "not enough data yet" below each minimum and numbers above', () => {
  const few = measureLines(measureHistory([]));
  assert.equal(few.length, 7);
  assert.ok(few.every(l => /not enough data yet/.test(l)));
  assert.match(few[0], new RegExp(`0 of ${MIN_N.queue}`));
  const log = Array.from({ length: 10 }, (_, i) => filing({ queuePos: i < 7 ? i : 40, deck: 100, band: 'sure', trackIds: ['k' + i] }));
  const lines = measureLines(measureHistory(log));
  assert.match(lines[0], /skip rate 0% in the first 20 cards \(7\), 0% in the rest \(3\)/);
  assert.match(lines[1], /0% of 10 sure-band/);
  assert.match(lines[2], /not enough/);
});

test('D1: a batch filing counts, and a grouped undo undoes every member', () => {
  const g = 'batch1';
  const mk = (pl, t) => ({ at: at(), op: 'add', playlistId: pl, trackIds: [t], reason: 'filed the sure ones', band: 'sure', queuePos: 0, group: g });
  const a = mk('p1', 'a'), b = mk('p2', 'b');
  let m = measureHistory([a, b]);
  assert.equal(m.batch.n, 2); assert.equal(m.batch.back, 0); assert.equal(m.batch.precision, 1);
  assert.equal(m.queue.n, 0); // a batch says nothing about queue order
  // The undo entry names only the first step; both were undone.
  m = measureHistory([a, b, { at: at(), op: 'undo', of: a.at, ofGroup: g }]);
  assert.equal(m.batch.back, 2); assert.equal(m.batch.precision, 0);
  m = measureHistory([a, b, { at: at(), op: 'undo', of: a.at }]); // older log, no ofGroup
  assert.equal(m.batch.back, 2);
  // undoneAt on one member alone also takes the group.
  m = measureHistory([{ ...a, undoneAt: 'x' }, b]);
  assert.equal(m.batch.back, 2);
  // A later removal from one playlist reverses only that member.
  m = measureHistory([a, b, { at: at(), op: 'remove', playlistId: 'p2', trackIds: ['b'] }]);
  assert.equal(m.batch.back, 1); assert.equal(m.batch.precision, 0.5);
});

test('D2: queue order can fail: a head skipped as often as the tail does not beat it', () => {
  const mk = (headSkips, tailSkips) => [
    ...Array.from({ length: 10 }, (_, i) => (i < headSkips ? skip({ queuePos: i }) : filing({ queuePos: i, deck: 100, trackIds: ['h' + i] }))),
    ...Array.from({ length: 10 }, (_, i) => (i < tailSkips ? skip({ queuePos: 40 + i }) : filing({ queuePos: 40 + i, deck: 100, trackIds: ['t' + i] }))),
  ];
  let m = measureHistory(mk(1, 6));       // head 10%, tail 60%: the order is working
  assert.equal(m.queue.beatsTail, true);
  assert.doesNotMatch(measureLines(m)[0], /not helping/);
  m = measureHistory(mk(5, 5));           // no difference: it fails
  assert.equal(m.queue.beatsTail, false); assert.equal(m.queue.gap, 0);
  assert.match(measureLines(m)[0], /order is not helping/);
  m = measureHistory(mk(6, 2));           // worse than the tail
  assert.equal(m.queue.beatsTail, false); assert.ok(m.queue.gap < 0);
  // One side empty: no verdict, "not enough data yet".
  m = measureHistory(Array.from({ length: 12 }, (_, i) => filing({ queuePos: i, deck: 30, trackIds: ['e' + i] })));
  assert.equal(m.queue.beatsTail, null); assert.match(measureLines(m)[0], /not enough data yet/);
  // Entries without a position are left out.
  assert.equal(measureHistory([filing(), skip(), skip({ queuePos: 0 })]).queue.n, 1);
});

test('A5: a count below its minimum says how many more it needs', () => {
  const lines = measureLines(measureHistory([]));
  assert.ok(lines.some(l => /\(0 of 10, 10 more to measure this\)/.test(l)));
});

test('live hit rate: one decision per card, best rank, undone and unranked left out', () => {
  const log = [];
  // 15 cards filed at File's first pick, 4 at its second, 2 not offered.
  for (let i = 0; i < 15; i++) log.push(filing({ queuePos: 0, trackIds: ['a' + i], pickRank: 0 }));
  for (let i = 0; i < 4; i++) log.push(filing({ queuePos: 0, trackIds: ['b' + i], pickRank: 1 }));
  for (let i = 0; i < 2; i++) log.push(filing({ queuePos: 0, trackIds: ['c' + i], pickRank: -1 }));
  // One card into two playlists: second pick and first pick, counted once as first.
  log.push(filing({ queuePos: 3, trackIds: ['d'], playlistId: 'p2', pickRank: 1 }));
  log.push(filing({ queuePos: 3, trackIds: ['d'], playlistId: 'p3', pickRank: 0 }));
  // Undone, and logged before pickRank existed: neither counts.
  log.push(filing({ queuePos: 0, trackIds: ['u'], pickRank: 0, undoneAt: at() }));
  log.push(filing({ queuePos: 0, trackIds: ['old'] }));
  const m = measureHistory(log);
  assert.equal(m.picks.n, 22);
  assert.equal(m.picks.first, 16);
  assert.equal(m.picks.shown, 20);
  const line = measureLines(m).find(l => /Live hit rate/.test(l));
  assert.match(line, /73% of your last 22 filed tracks; one of its picks on 91%/);
  // Below the minimum it says how far there is to go.
  const few = measureLines(measureHistory(log.slice(0, 5))).find(l => /Live hit rate/.test(l));
  assert.match(few, /not enough data yet \(5 of 20/);
});

test('live hit rate reads only the latest 100 cards', () => {
  const log = [];
  for (let i = 0; i < 50; i++) log.push(filing({ queuePos: 0, trackIds: ['w' + i], pickRank: -1 }));
  for (let i = 0; i < 100; i++) log.push(filing({ queuePos: 0, trackIds: ['r' + i], pickRank: 0 }));
  const m = measureHistory(log);
  assert.equal(m.picks.n, HIT_WINDOW); assert.equal(m.picks.firstRate, 1);
});
