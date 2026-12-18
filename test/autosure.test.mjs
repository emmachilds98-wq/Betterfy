// Auto-file Sure (review round 2): opt-in, off by default; once per open; one
// History group with one Undo, the same as "File the N sure ones".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sureOnes } from '../core/review/filequeue.mjs';
import * as INBOX from '../web/screens/inbox.mjs';

const row = (id, i) => ({ id, artists: [{ id: 'a' + i, name: 'A' + i }], artist: 'A' + i, title: 'T' + id,
  added: '2026-01-01', skips: 0, suggest: [{ id: 'p1', name: 'One', score: 0.9 }] });

function mk(n = 3, ls = {}) {
  const log = [], adds = [], toasts = [], store = new Map(Object.entries(ls));
  const ctx = {
    S: { inboxAt: 0, fileSel: new Set() }, esc: x => String(x),
    R: { backlog: Array.from({ length: n }, (_, i) => row('t' + (i + 1), i)) },
    CFG: { p1: { name: 'One' } },
    LS: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) },
    fileSure: () => sureOnes(ctx.R.backlog, { picksOf: r => r.suggest, bandOf: () => 'HIGH' }),
    addTracks: async (pl, ids) => { adds.push([pl, ...ids]); },
    logAction: async e => { log.push(e); }, getLog: async () => [{ at: 'at' + log.length }],
    undoAction: async at => { toasts.push('undo ' + at); }, newGroup: () => 'G1',
    recordAccept: async () => {}, forgetAccept: async () => {},
    toast: (m, undo) => toasts.push([m, undo]), render() {},
  };
  return { ctx, log, adds, toasts, store };
}
const tick = () => new Promise(r => setTimeout(r, 5));

test('off by default: opening File files nothing, and the batch card offers the switch', async () => {
  INBOX.autoSureReset();
  const { ctx, adds } = mk(3);
  assert.equal(INBOX.autoSureOn(ctx), false);
  assert.equal(INBOX.autoSureKick(ctx), false);
  await tick();
  assert.deepEqual(adds, []);
  assert.match(INBOX.sureBatchHTML(ctx), /data-act="autosure" > From now on, file sure ones by themselves/);
});

test('switched on: the sure ones file by themselves once per open, as one group with one Undo', async () => {
  INBOX.autoSureReset();
  const { ctx, adds, log, toasts, store } = mk(3);
  INBOX.actions.autosure(ctx, { checked: true });
  assert.equal(store.get('bf_auto_sure'), '1');
  assert.equal(INBOX.autoSureKick(ctx), true);
  await tick();
  assert.deepEqual(adds, [['p1', 't1', 't2', 't3']]);
  assert.equal(log.length, 1);
  assert.equal(log[0].band, 'sure', 'Score still counts it as a sure filing');
  assert.match(log[0].reason, /by themselves/);
  const [msg, undo] = toasts.at(-1);
  assert.equal(msg, 'Filed 3 sure ones by themselves.');
  await undo();
  assert.ok(toasts.includes('undo at1'));
  // The File screen says what happened, with the way to stop it.
  assert.match(INBOX.sureBatchHTML(ctx), /3 sure ones were filed by themselves\. Undo is in History\..*data-act="autosure" checked/s);
  // Once per open: more sure cards later wait for the button.
  ctx.R.backlog.push(row('t9', 9), row('t10', 10));
  assert.equal(INBOX.autoSureKick(ctx), false);
});

test('not while a roll-forward or another filing is going, and nothing when none are sure', async () => {
  INBOX.autoSureReset();
  const on = { bf_auto_sure: '1' };
  const a = mk(3, on); a.ctx.S.roll = { rows: [] };
  assert.equal(INBOX.autoSureKick(a.ctx), false);
  const b = mk(3, on); b.ctx.S.filing = true;
  assert.equal(INBOX.autoSureKick(b.ctx), false);
  const c = mk(0, on);
  assert.equal(INBOX.autoSureKick(c.ctx), false);
});

test('switching it off stops it and clears the note', () => {
  INBOX.autoSureReset();
  const { ctx, store } = mk(1, { bf_auto_sure: '1' });
  ctx.S.autoSured = 2;
  INBOX.actions.autosure(ctx, { checked: false });
  assert.equal(store.has('bf_auto_sure'), false);
  assert.equal(INBOX.sureBatchHTML(ctx), '');
});
