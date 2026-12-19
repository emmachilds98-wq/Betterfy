// BUILD-8 S2: small playlists borrow a sound. A playlist with under a dozen
// heard members is scored against its own members plus a few virtual members
// at its genre family's sound and at what its name means to the ear
// (core/intrinsic/audio.mjs addPriors / `prior`), measured as its own Score arm
// (loo.mjs 'prior'), decided per account (gate.mjs priorChoice), and on in File
// until a Score run can judge it (maest-run.mjs priorInUse).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { makeRecord, N_STYLES, EMB_DIM } from '../core/audio/record.mjs';
import { audioIndex, buildAudioProfiles, audioScores, addPriors, namedSound, namedShareOf, PRIOR_DEFAULT } from '../core/intrinsic/audio.mjs';
import { STYLE_LABELS } from '../core/sources/audio-vocab.mjs';
import { buildSpace, withAudioLayer } from '../core/intrinsic/space.mjs';
import { conceptsIn, playlistFamilies } from '../core/intrinsic/family.mjs';
import { placementAccuracy } from '../core/validate/loo.mjs';
import { priorChoice, earChoice, PRIOR_GATE } from '../core/validate/gate.mjs';
import { scoreArms, priorInUse, PRIOR_SETTING } from '../web/audio/maest-run.mjs';
import { borrowedLine } from '../web/screens/engine.mjs';

function rng(seed) { let s = seed >>> 0 || 1; return () => ((s = (s * 16807) % 2147483647) / 2147483647) - 0.5; }
const hash = id => [...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
const dir = salt => { const r = rng(salt); return Float32Array.from({ length: EMB_DIM }, r); };
const norm = v => { const n = Math.hypot(...v); return Float32Array.from(v, x => x / n); };
const STYLE = label => { const i = STYLE_LABELS.indexOf(label); assert.ok(i >= 0, label); return i; };
const rec = (id, base, { noise = 0.55, style = 'Electronic---Techno' } = {}) => {
  const r = rng(hash(id)), b = norm(base);
  const activations = new Float32Array(N_STYLES).fill(0.01); activations[STYLE(style)] = 0.6;
  return makeRecord({ id, isrc: 'GBXXX0000001', activations, embeddings: Float32Array.from(b, v => v + noise * r() / Math.sqrt(EMB_DIM) * 8), patches: 1,
                      source: { kind: 'deezer-isrc', deezerId: 1, windows: [[0, 165000]], seconds: 10 }, mel: '1.0.0', at: 1000 });
};
const track = (id, i) => ({ id, name: id, artists: [{ id: `ar-${id}`, name: id }], albumId: `al-${id}`, albumType: 'single',
  albumTracks: 1, trackNo: 1, released: '2020-03-01', duration_ms: 300000, explicit: false, isrc: `GBAAA20${String(10000 + i).slice(0, 5)}`,
  popularity: 50, added_at: new Date(Date.UTC(2025, 0, 1, 0, i)).toISOString() });

/**
 * A small "Dancehall" playlist (7 tracks, heard loosely) beside two big
 * playlists, one of which sits close to it, and a pile of liked tracks no
 * playlist holds that the ear hears as dancehall. Every track has its own
 * artist, so sound is the only evidence. Plus a small "Late Night House"
 * with a big "House" sibling, for the family path.
 */
function smallLibrary() {
  const D = dir(11), H = dir(23), R = dir(37), T = dir(51);
  const near = Float32Array.from(D, (v, i) => 0.55 * v + 0.45 * R[i]);
  const playlists = [], records = [], liked = [];
  let n = 0;
  const add = (pid, name, base, count, o = {}) => {
    const tracks = [];
    for (let i = 0; i < count; i++) { const id = `${pid}-t${i}`; tracks.push(track(id, n++)); records.push(rec(id, base, o)); }
    playlists.push({ id: pid, name, tracks });
  };
  add('p-dh', 'Dancehall', D, 7, { noise: 2.2, style: 'Reggae---Dancehall' });
  add('p-rnb', 'R&B Slow Jams', near, 30, { style: 'Funk / Soul---Contemporary R&B' });
  add('p-techno', 'Techno', T, 30);
  add('p-house', 'House', H, 30, { style: 'Electronic---House' });
  add('p-lnh', 'Late Night House', H, 6, { noise: 2.2, style: 'Electronic---Deep House' });
  // Liked, in no playlist: what the ear hears as dancehall.
  for (let i = 0; i < 30; i++) { const id = `liked-dh-${i}`; liked.push(track(id, n++)); records.push(rec(id, D, { style: 'Reggae---Dancehall' })); }
  return { lib: { playlists, all: [...playlists.flatMap(p => p.tracks), ...liked] }, records };
}

test('names are read in parts: the second genre of "Dancehall & Early Jungle alarms" is not lost', () => {
  assert.deepEqual(conceptsIn('Dancehall & Early Jungle alarms'), ['dancehall', 'jungle']);
  assert.deepEqual(conceptsIn('Dancehall'), ['dancehall']);
  assert.deepEqual(conceptsIn('Late Night House'), ['house']);
  assert.deepEqual(conceptsIn('House & Garage'), ['house', 'uk-garage']);
  // Two genres from two families: a family of its own, as before.
  assert.equal(playlistFamilies([{ id: 'x', name: 'Dancehall & Early Jungle alarms' }]).get('x'), 'own:x');
});

test('namedShareOf and namedSound: the ear\'s own styles give a genre name a sound', () => {
  const { records } = smallLibrary();
  const index = audioIndex(records);
  assert.ok(namedShareOf(index.get('liked-dh-0').styles, 'dancehall') >= 0.8);
  assert.equal(namedShareOf(index.get('p-techno-t0').styles, 'dancehall'), 0);
  assert.ok(namedShareOf(index.get('liked-dh-0').styles, 'reggae') >= 0.8, 'a parent genre counts its children');
  const s = namedSound(index, ['dancehall']);
  assert.ok(s && s.n >= 30);
  assert.equal(namedSound(index, ['jungle']), null, 'nothing heard as jungle: no sound');
  // A Score fold never lends its own tracks.
  const skip = new Set([...index.keys()].filter(id => id.startsWith('liked-dh-') && +id.split('-')[2] >= 5));
  assert.equal(namedSound(index, ['dancehall'], { skip, minNamed: 20 }), null);
});

test('without prior every score is exactly as before; with it the small playlists borrow and the big ones do not', () => {
  const { lib, records } = smallLibrary();
  const index = audioIndex(records);
  const space = buildSpace(lib, {});
  const plain = withAudioLayer(space, { index, learn: false });
  const lean = withAudioLayer(space, { index, learn: false, prior: PRIOR_DEFAULT });
  assert.equal('prior' in plain.audio, false);
  for (const p of plain.audio.profiles.values()) assert.equal(p.prior, undefined);
  const prof = id => lean.audio.profiles.get(id);
  assert.equal(prof('p-dh').priorFrom, 'name', 'Dancehall is alone in its family: its name lends the sound');
  assert.equal(prof('p-lnh').priorFrom, 'both', 'Late Night House: House is its family, and the ear hears house');
  assert.equal(prof('p-house').prior, undefined, '30 heard: no borrowing');
  assert.equal(prof('p-techno').prior, undefined);
  const t = lib.playlists.find(p => p.id === 'p-techno').tracks[0];
  const a = audioScores(t, plain), b = audioScores(t, lean);
  assert.equal(b.get('p-techno'), a.get('p-techno'), 'a big playlist scores as before');
  assert.equal(b.get('p-house'), a.get('p-house'));
  // A liked dancehall track is nearer the small Dancehall playlist with its borrowed sound.
  const dh = lib.all.find(x => x.id === 'liked-dh-0');
  assert.ok(audioScores(dh, lean).get('p-dh') > audioScores(dh, plain).get('p-dh'));
  // The leave-one-out path keeps the borrowed sound.
  const own = lib.playlists[0].tracks[0];
  assert.notDeepEqual(audioScores(own, lean, { leaveOneOut: true }).get('p-dh'), audioScores(own, plain, { leaveOneOut: true }).get('p-dh'));
});

test('addPriors: a name with no genre borrows nothing, and the borrowed share fades as members arrive', () => {
  const { lib, records } = smallLibrary();
  const index = audioIndex(records);
  const space = buildSpace({ ...lib, playlists: lib.playlists.map(p => (p.id === 'p-dh' ? { ...p, name: 'Sunday stuff' } : p)) }, {});
  const lean = withAudioLayer(space, { index, learn: false, prior: PRIOR_DEFAULT });
  assert.equal(lean.audio.profiles.get('p-dh').prior, undefined, 'no genre in the name, no family: nothing to borrow');
  // Fewer than minOwn heard members: still not judged.
  const profiles = buildAudioProfiles(space, index).profiles;
  assert.equal(addPriors(profiles, new Map()), 0);
  const tiny = buildAudioProfiles([{ id: 'p-dh', name: 'Dancehall', tracks: lib.playlists[0].tracks.slice(0, 2) }], index,
    { prior: { ...PRIOR_DEFAULT, families: new Map([['p-dh', 'reggae']]), named: new Map([['p-dh', ['dancehall']]]) } });
  const dh = lib.all.find(x => x.id === 'liked-dh-0');
  assert.equal(audioScores(dh, tiny).get('p-dh'), null, `${PRIOR_DEFAULT.minOwn} own members needed`);
  const three = buildAudioProfiles([{ id: 'p-dh', name: 'Dancehall', tracks: lib.playlists[0].tracks.slice(0, 3) }], index,
    { prior: { ...PRIOR_DEFAULT, families: new Map([['p-dh', 'reggae']]), named: new Map([['p-dh', ['dancehall']]]) } });
  assert.equal(typeof audioScores(dh, three).get('p-dh'), 'number', 'judged from 3 with a borrowed sound');
});

test('S2 measured: the prior arm on held-out folds, against the first ear on the same tracks', () => {
  const { lib, records } = smallLibrary();
  const acc = placementAccuracy(lib, { audio: { records, learn: false, arms: ['prior'] }, limit: 600 });
  const w = acc.withAudio, a = w.arms.prior, c = w.priorChoice;
  console.log(`S2 fixture: first ear top-1 ${(w.top1 * 100).toFixed(1)}%, with borrowing ${(a.top1 * 100).toFixed(1)}%; `
    + `small-playlist recall ${(a.smallBase.top3 * 100).toFixed(1)}% -> ${(a.small.top3 * 100).toFixed(1)}%, `
    + `top-1 ${(a.smallBase.top1 * 100).toFixed(1)}% -> ${(a.small.top1 * 100).toFixed(1)}% on ${a.small.scored} tracks; ${c.text}`);
  assert.equal(w.choice.ear, 'effnet', 'prior is never an ear');
  assert.deepEqual(a.borrowed.map(s => s.id).sort(), ['p-dh', 'p-lnh']);
  assert.ok(a.small.scored >= 10 && a.small.scored <= 13);
  assert.ok(a.small.top1 - a.smallBase.top1 >= PRIOR_GATE.minLift, 'small playlists found first far more often');
  assert.ok(a.rest.top1 >= a.restBase.top1 - PRIOR_GATE.maxLoss, 'no loss on the other playlists');
  assert.equal(c.reason, 'UNDECIDED', 'under the 15 tracks the gate needs');
  assert.match(borrowedLine(w, id => lib.playlists.find(p => p.id === id)?.name),
    /^Small playlists borrowing a sound: (Late Night House|Dancehall) \(\d+ heard, from (its name|family and name)\)/);
});

test('the first ear and its gate do not move when the prior arm is added', () => {
  const { lib, records } = smallLibrary();
  const plain = placementAccuracy(lib, { audio: { records, learn: false }, limit: 600 });
  const acc = placementAccuracy(lib, { audio: { records, learn: false, arms: ['prior'] }, limit: 600 });
  const { arms, priorChoice: _c, choice: _e, gate: _g, ...w } = acc.withAudio;
  const { gate: _h, ...p } = plain.withAudio;
  assert.deepEqual(w, p);
  assert.ok(arms.prior);
  assert.equal(earChoice(acc).reason, 'NO_ARMS', 'prior is not counted as a second ear');
});

test('priorChoice: used only with a passed gate, 15 tracks, +10 recall on them, and no loss elsewhere', () => {
  const base = { top1: 0.5, neverFiled: { top1: 0.3 } };
  const arm = (o = {}) => ({ top1: 0.51, neverFiled: { top1: 0.3 }, gate: { pass: true }, borrowed: [{ id: 'p', members: 7, from: 'name' }],
                             small: { scored: 20, top1: 0.5 }, smallBase: { scored: 20, top1: 0.4 },
                             rest: { scored: 500, top1: 0.5 }, restBase: { scored: 500, top1: 0.5 }, ...o });
  const acc = a => ({ withAudio: { ...base, arms: { prior: a } } });
  assert.equal(priorChoice({ withAudio: base }).reason, 'NO_ARM');
  assert.equal(priorChoice(acc(arm({ borrowed: [] }))).reason, 'NO_SMALL');
  assert.equal(priorChoice(acc(arm({ small: { scored: 14, top1: 0.9 } }))).reason, 'UNDECIDED');
  assert.equal(priorChoice(acc(arm({ gate: { pass: null } }))).reason, 'UNDECIDED');
  assert.equal(priorChoice(acc(arm())).use, true, 'exactly +10 recall');
  assert.equal(priorChoice(acc(arm({ small: { scored: 20, top1: 0.499 } }))).use, false);
  assert.equal(priorChoice(acc(arm({ rest: { scored: 500, top1: 0.494 } }))).use, false, 'a loss on the other playlists');
  assert.equal(priorChoice(acc(arm({ neverFiled: { top1: 0.29 } }))).use, false, 'a loss on never-filed');
  assert.equal(priorChoice(acc(arm({ gate: { pass: false } }))).use, false);
  assert.match(priorChoice(acc(arm())).text, /\+10 points recall on 20 tracks in them, \+0 points on the rest — used/);
});

test('page: Score asks for the arm whenever something is heard; File borrows until a run judges it, then as that run says', () => {
  assert.equal(PRIOR_SETTING, PRIOR_DEFAULT);
  assert.deepEqual(scoreArms(new Map([['x', {}]])), ['near', 'centres', 'prior']);
  assert.equal(priorInUse(null), true, 'a new account, no Score run yet');
  assert.equal(priorInUse({ ear: 'effnet', priorDefault: true }), true, 'a run that could not judge it');
  assert.equal(priorInUse({ ear: 'effnet', prior: true }), true);
  assert.equal(priorInUse({ ear: 'effnet' }), false, 'judged and not used');
  assert.equal(priorInUse({ ear: 'effnet', prior: true }, 'maest'), false);
  assert.equal(borrowedLine({}), null);
});

test('playlist names people use resolve to a genre, so a new account\'s playlists have a family and a name to borrow from', () => {
  const names = ['Bashment', 'Afrobeats', 'Amapiano', 'Afropop', 'Highlife', 'Soca', 'Dembow', 'Cumbia', 'Reggaeton', 'UK Drill', 'Grime', 'Phonk',
    'Hyperpop', 'Shoegaze', 'Emo', 'Pop Punk', 'Madchester', 'Vaporwave', 'Synthwave', 'Electroclash', 'Lo-fi', 'Jersey Club', 'Gqom',
    'Footwork', 'Jungle', 'Liquid', 'Rollers', 'Garage', 'Bassline', 'Dubstep', 'Trance', 'Hardstyle', 'Deep House', 'Melodic Techno',
    'Trip Hop', 'Neo Soul', 'Jazz Rap', 'Bossa Nova', 'Country', 'Folk', 'Classical', 'Indie', 'Ambient', 'Disco', 'Italo Disco'];
  const miss = names.filter(n => !conceptsIn(n).length);
  assert.deepEqual(miss, [], `no genre for: ${miss.join(', ')}`);
  assert.deepEqual(conceptsIn('Bashment'), ['dancehall']);
  assert.deepEqual(conceptsIn('Emo'), ['punk']);
  // The names land where the ear's own Discogs styles already do, so a name's sound can be found.
  for (const [name, style] of [['Emo', 'Rock---Emo'], ['Highlife', 'Folk, World, & Country---Highlife'], ['Vaporwave', 'Electronic---Vaporwave'], ['Bashment', 'Reggae---Dancehall']])
    assert.equal(namedShareOf([[STYLE(style), 0.6]], conceptsIn(name)[0]), 1, name);
});

test('naming by sound hears the account\'s own sub-genre playlists, whatever words are round the genre', async () => {
  const { genreMembership, filedNeighbours } = await import('../core/audio/match.mjs');
  const { identify } = await import('../core/audio/identify.mjs');
  const J = dir(71);
  const playlists = [{ id: 'j', name: 'Jungle Alarms', tracks: [] }, { id: 'd', name: 'Dancehall & Early Jungle alarms', tracks: [] }];
  const records = [];
  for (let i = 0; i < 10; i++) { const id = `j${i}`; playlists[0].tracks.push(track(id, i)); records.push(rec(id, J, { style: 'Electronic---Drum n Bass' })); }
  const m = genreMembership({ playlists });
  assert.deepEqual(m.playlists.get('j').concepts, ['jungle'], 'was [] before: "Jungle Alarms" said no genre');
  assert.deepEqual(m.playlists.get('d').concepts, ['dancehall', 'jungle']);
  const probe = rec('probe', J, { style: 'Electronic---Drum n Bass' });
  const index = audioIndex([...records, probe]);
  const out = identify(probe, { neighbours: filedNeighbours('probe', index, m) });
  assert.equal(out.genre.slug, 'drum-and-bass');
  assert.equal(out.sub?.slug, 'jungle', 'your Jungle playlist names the sub-genre the model alone calls plain drum & bass');
});
