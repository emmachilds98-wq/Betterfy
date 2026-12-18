// BUILD-8 B1 (and SOUND-ENGINE B2): big mixed playlists. A playlist that holds
// two or three sounds is scored against its nearest sound as well as its
// average (core/intrinsic/audio.mjs soundClusters / `centres`), measured as its
// own Score arm (loo.mjs 'centres'), decided per account (gate.mjs
// centresChoice), and used by File only when chosen (maest-run.mjs centresInUse).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { makeRecord, N_STYLES, EMB_DIM } from '../core/audio/record.mjs';
import { audioIndex, buildAudioProfiles, audioScores, soundClusters, CENTRES_DEFAULT } from '../core/intrinsic/audio.mjs';
import { buildSpace } from '../core/intrinsic/space.mjs';
import { placementAccuracy } from '../core/validate/loo.mjs';
import { centresChoice, earChoice, CENTRES_GATE } from '../core/validate/gate.mjs';
import { scoreArms, centresInUse, CENTRES_SETTING } from '../web/audio/maest-run.mjs';
import { splitsLine } from '../web/screens/engine.mjs';

function rng(seed) { let s = seed >>> 0 || 1; return () => ((s = (s * 16807) % 2147483647) / 2147483647) - 0.5; }
const hash = id => [...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
const dir = salt => { const r = rng(salt); return Float32Array.from({ length: EMB_DIM }, r); };
const norm = v => { const n = Math.hypot(...v); return Float32Array.from(v, x => x / n); };
const rec = (id, base, noise = 0.55) => {
  const r = rng(hash(id)), b = norm(base);
  const activations = new Float32Array(N_STYLES).fill(0.01); activations[3] = 0.5;
  return makeRecord({ id, isrc: 'GBXXX0000001', activations, embeddings: Float32Array.from(b, v => v + noise * r() / Math.sqrt(EMB_DIM) * 8), patches: 1,
                      source: { kind: 'deezer-isrc', deezerId: 1, windows: [[0, 165000]], seconds: 10 }, mel: '1.0.0', at: 1000 });
};
const track = (id, i) => ({ id, name: id, artists: [{ id: `ar-${id}`, name: id }], albumId: `al-${id}`, albumType: 'single',
  albumTracks: 1, trackNo: 1, released: '2020-03-01', duration_ms: 300000, explicit: false, isrc: `GBAAA20${String(10000 + i).slice(0, 5)}`,
  popularity: 50, added_at: new Date(Date.UTC(2025, 0, 1, 0, i)).toISOString() });

/**
 * Two mixed playlists, each two sounds under one name, and beside each a
 * playlist whose one sound sits exactly between them: the mixed playlist's
 * average lands on its neighbour, so its tracks are filed next door. Every
 * track has its own artist, so sound is the only evidence.
 */
function mixedLibrary() {
  const S = Array.from({ length: 8 }, (_, i) => dir(101 + i * 7919));
  const mid = (a, b) => Float32Array.from(S[a], (v, i) => v + S[b][i]);
  const playlists = [], records = [];
  let n = 0;
  const add = (pid, name, parts) => {
    const tracks = [];
    for (const [base, count] of parts) for (let i = 0; i < count; i++) {
      const id = `${pid}-t${tracks.length}`; tracks.push(track(id, n++)); records.push(rec(id, base));
    }
    playlists.push({ id: pid, name, tracks });
  };
  add('p-alt', 'Alt/Indie', [[S[0], 20], [S[1], 20]]);
  add('p-between', 'Indie Pop', [[mid(0, 1), 20]]);
  add('p-rap', 'Chill Rap', [[S[2], 18], [S[3], 18]]);
  add('p-lofi', 'Lo-fi', [[mid(2, 3), 20]]);
  add('p-dnb', 'DnB', [[S[4], 25]]);
  add('p-house', 'House', [[S[5], 25]]);
  return { lib: { playlists, all: playlists.flatMap(p => p.tracks) }, records };
}

test('soundClusters finds two sounds in a two-sound playlist and none in a one-sound one', () => {
  const { lib, records } = mixedLibrary();
  const index = audioIndex(records);
  const ids = p => lib.playlists.find(x => x.id === p).tracks.map(t => t.id);
  const two = soundClusters(ids('p-alt'), index);
  assert.ok(two, 'Alt/Indie holds two sounds');
  assert.equal(two.k, 2);
  assert.deepEqual([...two.sizes].sort(), [20, 20]);
  assert.ok(two.sil >= CENTRES_DEFAULT.minSil);
  assert.equal(soundClusters(ids('p-dnb'), index), null, 'one sound stays one');
  assert.equal(soundClusters(ids('p-dnb').slice(0, 10), index), null, 'too few members to split');
  // Deterministic: the same answer in any member order.
  const again = soundClusters([...ids('p-alt')].reverse(), index);
  assert.deepEqual(again.sizes, two.sizes); assert.equal(again.sil, two.sil);
});

test('without centres every score is exactly as before; with them a track is pulled to its own sound', () => {
  const { lib, records } = mixedLibrary();
  const index = audioIndex(records);
  const space = buildSpace(lib, {});
  const plain = buildAudioProfiles(space, index);
  assert.equal('centres' in plain, false);
  for (const p of plain.profiles.values()) assert.equal(p.centres, undefined);
  const split = buildAudioProfiles(space, index, { centres: CENTRES_DEFAULT });
  assert.deepEqual(split.centres, { mix: CENTRES_DEFAULT.mix });
  assert.ok(split.profiles.get('p-alt').centres && !split.profiles.get('p-house').centres);
  const t = lib.playlists[0].tracks[0];
  const a = audioScores(t, plain), b = audioScores(t, split);
  assert.ok(b.get('p-alt') > a.get('p-alt'), 'nearer its own sound');
  assert.equal(b.get('p-house'), a.get('p-house'), 'a one-sound playlist scores as before');
  // The leave-one-out path keeps the average alone: its sounds still hold the track.
  assert.deepEqual(audioScores(t, split, { leaveOneOut: true }), audioScores(t, plain, { leaveOneOut: true }));
});

test('B1 measured: the centres arm on held-out folds, against the first ear on the same tracks', () => {
  const { lib, records } = mixedLibrary();
  const acc = placementAccuracy(lib, { audio: { records, learn: false, arms: ['centres'] }, limit: 600 });
  const w = acc.withAudio, a = w.arms.centres, c = w.centresChoice;
  console.log(`B1 fixture: first ear top-1 ${(w.top1 * 100).toFixed(1)}%, with several sounds ${(a.top1 * 100).toFixed(1)}%; `
    + `in split playlists ${(a.splitBase.top1 * 100).toFixed(1)}% -> ${(a.split.top1 * 100).toFixed(1)}% on ${a.split.scored} tracks; ${c.text}`);
  assert.equal(w.choice.ear, 'effnet', 'centres is never an ear');
  assert.deepEqual(a.splits.map(s => s.id).sort(), ['p-alt', 'p-rap']);
  assert.ok(a.split.scored >= 40);
  assert.ok(a.split.top1 - a.splitBase.top1 >= CENTRES_GATE.minLift, 'clears +5 on the playlists it splits');
  assert.ok(a.top1 >= w.top1, 'no loss overall');
  assert.equal(typeof c.use, 'boolean');
  assert.match(splitsLine(w, id => lib.playlists.find(p => p.id === id)?.name), /^Holds several sounds: (Alt\/Indie|Chill Rap) \(2 sounds, \d+ heard\); /);
});

test('the first ear and its gate do not move when the centres arm is added', () => {
  const { lib, records } = mixedLibrary();
  const plain = placementAccuracy(lib, { audio: { records, learn: false }, limit: 600 });
  const acc = placementAccuracy(lib, { audio: { records, learn: false, arms: ['centres'] }, limit: 600 });
  const { arms, centresChoice: _c, choice: _e, gate: _g, ...w } = acc.withAudio;
  const { gate: _h, ...p } = plain.withAudio;
  assert.deepEqual(w, p);
  assert.ok(arms.centres);
  assert.equal(earChoice(acc).reason, 'NO_ARMS', 'centres is not counted as a second ear');
});

test('centresChoice: used only with a passed gate, 20 tracks, +5 on them, and no loss elsewhere', () => {
  const base = { top1: 0.5, neverFiled: { top1: 0.3 } };
  const arm = (o = {}) => ({ top1: 0.52, neverFiled: { top1: 0.3 }, gate: { pass: true }, splits: [{ id: 'p', k: 2, members: 30 }],
                             split: { scored: 30, top1: 0.4 }, splitBase: { scored: 30, top1: 0.35 }, ...o });
  const acc = a => ({ withAudio: { ...base, arms: { centres: a } } });
  assert.equal(centresChoice({ withAudio: base }).reason, 'NO_ARM');
  assert.equal(centresChoice(acc(arm({ splits: [] }))).reason, 'NO_SPLITS');
  assert.equal(centresChoice(acc(arm({ split: { scored: 19, top1: 0.9 } }))).reason, 'UNDECIDED');
  assert.equal(centresChoice(acc(arm({ gate: { pass: null } }))).reason, 'UNDECIDED');
  assert.equal(centresChoice(acc(arm())).use, true, 'exactly +5 on the split playlists');
  assert.equal(centresChoice(acc(arm({ split: { scored: 30, top1: 0.399 } }))).use, false);
  assert.equal(centresChoice(acc(arm({ top1: 0.494 }))).use, false, 'a loss overall');
  assert.equal(centresChoice(acc(arm({ neverFiled: { top1: 0.29 } }))).use, false, 'a loss on never-filed');
  assert.equal(centresChoice(acc(arm({ gate: { pass: false } }))).use, false);
  assert.match(centresChoice(acc(arm())).text, /\+5 points on 30 tracks in them, \+2 points overall — used/);
});

test('page: Score asks for the arm whenever something is heard; File uses it only when chosen, on the first ear', () => {
  assert.equal(CENTRES_SETTING, CENTRES_DEFAULT);
  assert.equal(centresInUse(null), false);
  assert.equal(centresInUse({ ear: 'effnet', centres: true }), true);
  assert.equal(centresInUse({ ear: 'effnet', centres: true }, 'maest'), false);
  assert.equal(centresInUse({ ear: 'effnet', near: true }), false);
  assert.equal(splitsLine({}), null);
});
