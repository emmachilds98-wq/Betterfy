// BUILD-8 N1: an artist's pooled sound. A never-filed artist's one track is a
// noisy read of its sound; its other heard tracks (liked, not filed anywhere)
// average the noise out. Measured as the 'artist' Score arm against the first
// ear on the same held-out tracks, decided per account (gate.mjs artistChoice),
// used by File only when chosen (maest-run.mjs artistInUse).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { makeRecord, N_STYLES, EMB_DIM } from '../core/audio/record.mjs';
import { audioIndex, buildAudioProfiles, audioScores, tracksByArtist, ARTIST_POOL_DEFAULT } from '../core/intrinsic/audio.mjs';
import { buildSpace, tracksByArtist as fromSpace } from '../core/intrinsic/space.mjs';
import { placementAccuracy } from '../core/validate/loo.mjs';
import { artistChoice, earChoice, ARTIST_GATE } from '../core/validate/gate.mjs';
import { scoreArms, artistInUse, ARTIST_POOL_SETTING } from '../web/audio/maest-run.mjs';

function rng(seed) { let s = seed >>> 0 || 1; return () => ((s = (s * 16807) % 2147483647) / 2147483647) - 0.5; }
const hash = id => [...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
const dir = salt => { const r = rng(salt); return Float32Array.from({ length: EMB_DIM }, r); };
const norm = v => { const n = Math.hypot(...v); return Float32Array.from(v, x => x / n); };
const rec = (id, base, noise) => {
  const r = rng(hash(id)), b = norm(base);
  const activations = new Float32Array(N_STYLES).fill(0.01); activations[3] = 0.5;
  return makeRecord({ id, isrc: 'GBXXX0000001', activations, embeddings: Float32Array.from(b, v => v + noise * r() / Math.sqrt(EMB_DIM) * 8), patches: 1,
                      source: { kind: 'deezer-isrc', deezerId: 1, windows: [[0, 165000]], seconds: 10 }, mel: '1.0.0', at: 1000 });
};
let N = 0;
const track = (id, artist) => ({ id, name: id, artists: [{ id: artist, name: artist }], albumId: `al-${id}`, albumType: 'single',
  albumTracks: 1, trackNo: 1, released: '2020-03-01', duration_ms: 300000, explicit: false, isrc: `GBAAA20${String(10000 + N).slice(0, 5)}`,
  popularity: 50, added_at: new Date(Date.UTC(2025, 0, 1, 0, N++)).toISOString() });

/**
 * Five playlists, each with 20 clean tracks by their own artists, and 12 more
 * artists each with one filed track and three liked, unfiled ones, all noisy.
 * Held out, those 12 artists are never filed, and their liked tracks are all
 * the account knows about how they sound.
 */
function poolLibrary() {
  const S = Array.from({ length: 5 }, (_, i) => dir(301 + i * 7919));
  const playlists = [], liked = [], records = [];
  S.forEach((s, p) => {
    const tracks = [];
    for (let i = 0; i < 20; i++) { const id = `p${p}-c${i}`; tracks.push(track(id, `ar-p${p}-c${i}`)); records.push(rec(id, s, 0.6)); }
    for (let k = 0; k < 12; k++) {
      const artist = `ar-p${p}-x${k}`;
      const id = `p${p}-x${k}`; tracks.push(track(id, artist)); records.push(rec(id, s, 9));
      for (let j = 0; j < 3; j++) { const lid = `${id}-l${j}`; liked.push(track(lid, artist)); records.push(rec(lid, s, 9)); }
    }
    playlists.push({ id: `pl${p}`, name: `Playlist ${p}`, tracks });
  });
  return { lib: { playlists, liked }, records };
}

test('tracksByArtist covers playlists and liked songs once each', () => {
  const { lib } = poolLibrary();
  const m = tracksByArtist(lib);
  assert.equal(fromSpace, tracksByArtist, 're-exported for the page');
  assert.deepEqual(m.get('ar-p0-x0'), ['p0-x0', 'p0-x0-l0', 'p0-x0-l1', 'p0-x0-l2']);
  assert.deepEqual(m.get('ar-p0-c0'), ['p0-c0']);
});

test('without artistPool scores are as before; with it only artists with enough heard tracks move', () => {
  const { lib, records } = poolLibrary();
  const index = audioIndex(records), space = buildSpace(lib, {});
  const plain = buildAudioProfiles(space, index);
  assert.equal('artistPool' in plain, false);
  const pooled = buildAudioProfiles(space, index, { artistPool: { ...ARTIST_POOL_DEFAULT, byArtist: tracksByArtist(lib) } });
  const lone = lib.playlists[0].tracks[0], many = lib.playlists[0].tracks[20];
  assert.deepEqual(audioScores(lone, pooled), audioScores(lone, plain), 'one heard track: nothing to pool');
  assert.notDeepEqual(audioScores(many, pooled), audioScores(many, plain));
  // Over every pooled artist's filed track: placed in its own playlist at least as often.
  const top = m => [...m].sort((a, b) => b[1] - a[1])[0][0];
  let before = 0, after = 0;
  for (const p of lib.playlists) for (const t of p.tracks.slice(20)) {
    before += top(audioScores(t, plain)) === p.id; after += top(audioScores(t, pooled)) === p.id;
  }
  assert.ok(after >= before && after > 0, `${before} -> ${after}`);
  // Without byArtist the option is off.
  assert.equal('artistPool' in buildAudioProfiles(space, index, { artistPool: { mix: 0.5 } }), false);
});

test('N1 measured: the artist arm on held-out folds against the first ear', () => {
  const { lib, records } = poolLibrary();
  const acc = placementAccuracy(lib, { audio: { records, learn: false, arms: ['artist'] }, limit: 600 });
  const w = acc.withAudio, a = w.arms.artist, c = w.artistChoice;
  console.log(`N1 fixture: never-filed top-1 ${(w.neverFiled.top1 * 100).toFixed(1)}% -> ${(a.neverFiled.top1 * 100).toFixed(1)}% `
    + `on ${a.neverFiled.scored} tracks (${a.pooledNeverFiled} with 3+ heard to pool); overall ${(w.top1 * 100).toFixed(1)}% -> ${(a.top1 * 100).toFixed(1)}%; ${c.text}`);
  assert.equal(w.choice.ear, 'effnet');
  assert.equal(earChoice(acc).reason, 'NO_ARMS', 'artist is not counted as a second ear');
  assert.ok(a.pooledNeverFiled > 0);
  assert.ok(a.neverFiled.top1 - w.neverFiled.top1 >= ARTIST_GATE.minLift, 'clears +3 on never-filed artists');
  assert.ok(a.top1 >= w.top1 - ARTIST_GATE.maxLoss, 'no loss overall');
});

test('artistChoice: a passed gate, +3 on never-filed, no loss overall', () => {
  const base = { top1: 0.5, neverFiled: { top1: 0.3 } };
  const acc = a => ({ withAudio: { ...base, arms: { artist: { top1: 0.5, neverFiled: { top1: 0.33 }, gate: { pass: true }, ...a } } } });
  assert.equal(artistChoice({ withAudio: base }).reason, 'NO_ARM');
  assert.equal(artistChoice(acc({ gate: { pass: null } })).reason, 'UNDECIDED');
  assert.equal(artistChoice(acc({})).use, true, 'exactly the bar');
  assert.equal(artistChoice(acc({ neverFiled: { top1: 0.329 } })).use, false);
  assert.equal(artistChoice(acc({ top1: 0.494 })).use, false, 'a loss overall');
  assert.equal(artistChoice(acc({ gate: { pass: false } })).use, false);
  assert.match(artistChoice(acc({})).text, /\+3 points on never-filed artists, \+0 points overall — used/);
});

test('page: Score asks for the arm; File uses it only when chosen, on the first ear', () => {
  assert.deepEqual(scoreArms([{ id: 'x' }]).includes('artist'), true);
  assert.equal(ARTIST_POOL_SETTING, ARTIST_POOL_DEFAULT);
  assert.equal(artistInUse(null), false);
  assert.equal(artistInUse({ ear: 'effnet', artist: true }), true);
  assert.equal(artistInUse({ ear: 'effnet', artist: true }, 'maest'), false);
});
