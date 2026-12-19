// What a track sounds like, against what each of this account's playlists
// sounds like.
//
// WP-E1 of docs/AUDIO-BUILD-PLAN.md. Records come from the audio worker in the
// frozen shape of `core/audio/record.mjs`; this module turns them into one more
// nullable component for the intrinsic space, shaped like
// `bonus-rekordbox.mjs`: an index, a per-destination profile, and a score that
// is `null` — never 0 — whenever it cannot be judged.
//
// The rule it inherits from that module (and CLAUDE.md): with no audio records
// the engine's output is byte-identical. Nothing here touches a space; it only
// reads one. `combine()` drops null components and renormalises, so an account
// with no analysed tracks pays nothing. `test/audiocomponent.test.mjs` asserts
// it.
//
// Geometry, matching what phase 0 measured (scripts/audio-phase0/score.py §2,
// 58% top-1 / 76% top-2 by nearest centroid): every embedding is unit-normalised
// first, a playlist's centroid is the mean of its analysed members' unit
// embeddings renormalised, and a track scores the plain cosine to it. The score
// is a raw cosine in [-1, 1], not rescaled: how much weight it earns, and how
// sharply to read it, is WP-E2's measured decision and calibrate.mjs's fit, not
// a prior baked in here.
//
// Deliberately no import from `space.mjs`. WP-E2 wires this module into
// space.mjs, and `bundler.mjs` refuses an import cycle (there is no order to
// emit one in), so importing `MIN_DEFINITION_TRACKS` from there would make the
// wiring unbuildable. The value is restated as `MIN_AUDIO_MEMBERS` and a test
// pins the two equal, so they cannot drift apart silently.
import { validRecord, isCurrent, unpackEmbedding, earCurrent, EMB_DIM, MAEST_DIM } from '../audio/record.mjs';
import { styleHints } from '../sources/audio-vocab.mjs';
import { lineageOf } from '../ontology/index.mjs';

// 1.1.0 (WP-C1): `audioIndex(records, { ear })` can read the second ear.
// Without `ear` it is exactly 1.0.0.
// 1.2.0: `near` on the audio layer mixes in the nearest members (nearMix).
// Without it every score is exactly 1.1.0's.
export const AUDIO_COMPONENT_VERSION = '1.2.0';

/**
 * Which ear an index hears with (WP-C1). 'effnet' is the first ear and the
 * default. 'maest' is the second ear's embedding alone. 'both' joins the two
 * unit embeddings (each half weighted equally, then renormalised), so a
 * cosine on it is the mean of the two ears' cosines. An index never mixes
 * spaces: a 'maest' or 'both' index holds only tracks that have a current
 * `maest` field.
 */
export const EARS = Object.freeze(['effnet', 'maest', 'both']);
const EAR_DIM = { effnet: EMB_DIM, maest: MAEST_DIM, both: EMB_DIM + MAEST_DIM };

/**
 * A playlist needs this many *analysed* members before its sound is a
 * definition rather than a coincidence. Equal to space.mjs's
 * `MIN_DEFINITION_TRACKS` (pinned by test), and for the same reason: below it
 * a centroid is one or two records wearing a playlist's name.
 */
export const MIN_AUDIO_MEMBERS = 5;

const idOf = t => (typeof t === 'string' ? t : t?.id) || null;

/** Unit-normalise into a new Float32Array, or null for a zero/non-finite vector. */
function unit(v) {
  let ss = 0;
  for (let i = 0; i < v.length; i++) ss += v[i] * v[i];
  if (!(ss > 0) || !Number.isFinite(ss)) return null;
  const inv = 1 / Math.sqrt(ss);
  const out = new Float32Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = v[i] * inv;
  return out;
}

function dot(a, b) {
  let d = 0;
  for (let i = 0; i < a.length; i++) d += a[i] * b[i];
  return d;
}

/** Records may arrive as an array, any iterable, a Map, or a plain id → record object. */
function recordsOf(records) {
  if (!records || typeof records !== 'object') return [];
  if (records instanceof Map) return records.values();
  if (typeof records[Symbol.iterator] === 'function') return records;
  return Object.values(records);
}

/**
 * Spotify id → `{ emb, styles, rec }` for every usable analysed record.
 *
 * Usable means: passes `validRecord` (the shape check for anything read back
 * from storage), is not a miss, is from the current model (`isCurrent` — an
 * embedding from another backbone lives in a different space and must never
 * share a centroid with this one), and has a non-zero embedding. `emb` is
 * unit-normalised. Never throws: junk, misses and stale records are simply
 * not in the index, which is the ordinary case.
 *
 * Two records for one id: the newer (`at`) wins.
 *
 * @param {Iterable<object>|Record<string, object>|null} records
 * @param {{ mel?: string, ear?: 'effnet'|'maest'|'both' }} [opts]  `mel`: pass the
 *        page's MEL_VERSION to also drop records computed with another front
 *        end. `ear`: see EARS; default 'effnet'.
 * @returns {Map<string, { emb: Float32Array, styles: Array<[number, number]>, rec: object }>}
 */
export function audioIndex(records, { mel = undefined, ear = 'effnet' } = {}) {
  if (!EARS.includes(ear)) throw new Error(`unknown ear: ${ear}`);
  const index = new Map();
  for (const rec of recordsOf(records)) {
    if (!validRecord(rec) || rec.miss) continue;
    if (!isCurrent(rec, { mel })) continue;
    if (ear !== 'effnet' && !earCurrent(rec, 'maest')) continue;
    const prev = index.get(rec.id);
    if (prev && !((rec.at ?? 0) > (prev.rec.at ?? 0))) continue;
    let emb;
    try { emb = embeddingOf(rec, ear); } catch { emb = null; }
    if (!emb || emb.length !== EAR_DIM[ear]) continue;
    index.set(rec.id, { emb, styles: ear === 'maest' ? rec.maest.styles : rec.styles, rec });
  }
  return index;
}

/** One record's unit embedding as `ear` hears it, or null. */
function embeddingOf(rec, ear) {
  if (ear === 'effnet') return unit(unpackEmbedding(rec.emb));
  const m = unit(unpackEmbedding(rec.maest.emb));
  if (ear === 'maest') return m;
  const e = unit(unpackEmbedding(rec.emb));
  if (!e || !m) return null;
  const both = new Float32Array(e.length + m.length);
  both.set(e, 0); both.set(m, e.length);
  return unit(both);
}

/**
 * A playlist's sound: the mean of its analysed members' unit embeddings,
 * renormalised. `members` counts distinct analysed tracks (a track filed twice
 * is one sound, not two votes toward the definition threshold).
 *
 * Also carries what leave-one-out needs to be O(dimensions) instead of a
 * rebuild: `sum` (the un-normalised sum of member unit embeddings) and `ids`
 * (which tracks are in it). See `profileWithout`.
 *
 * @param {Iterable<string|{id:string}>} playlistTrackIds  ids or track objects
 * @param {Map} index  from `audioIndex`
 * @param {{ skip?: Set<string> }} [opts]  ids to treat as not filed (fold-level leave-out)
 * @returns {{ centroid: Float32Array|null, members: number, sum: Float64Array, ids: Set<string> } | null}
 *          null when no member is analysed. `centroid` is null only in the
 *          degenerate case of members cancelling to a zero vector.
 */
export function audioProfileOf(playlistTrackIds, index, { skip = null } = {}) {
  if (!index?.size || !playlistTrackIds) return null;
  const ids = new Set();
  let sum = null;
  for (const t of playlistTrackIds) {
    const id = idOf(t);
    if (!id || ids.has(id) || skip?.has(id)) continue;
    const row = index.get(id);
    if (!row) continue;
    ids.add(id);
    sum ??= new Float64Array(row.emb.length);
    for (let i = 0; i < sum.length; i++) sum[i] += row.emb[i];
  }
  if (!ids.size) return null;
  return { centroid: unit(sum), members: ids.size, sum, ids };
}

/**
 * Leave-one-out: the same profile with one member taken out, as if it had
 * never been filed there. Returns the profile unchanged when the track is not
 * one of its analysed members, and null when removing it leaves nothing.
 *
 * Why it exists: scoring a filed track against a centroid that contains the
 * track itself flatters every accuracy number (the track votes for its own
 * home). WP-E2's with/without harness and WP-L1's learning curves need the
 * honest version per track, and rebuilding every profile per track is
 * needlessly slow. The result equals `audioProfileOf` over the remaining
 * members up to float rounding (tested to 1e-6).
 */
export function profileWithout(profile, trackId, index) {
  const id = idOf(trackId);
  if (!profile || !id || !profile.ids?.has(id)) return profile ?? null;
  const row = index?.get(id);
  if (!row || profile.members <= 1) return null;
  const sum = Float64Array.from(profile.sum);
  for (let i = 0; i < sum.length; i++) sum[i] -= row.emb[i];
  const ids = new Set(profile.ids);
  ids.delete(id);
  return { centroid: unit(sum), members: ids.size, sum, ids, ...(profile.prior ? { prior: profile.prior, priorFrom: profile.priorFrom } : {}) };
}

/**
 * Small playlists borrow their family's sound (BUILD-8 S2). Seven heard tracks
 * are seven tracks, not a sound: Dancehall (0 of 7 right) and Late Night House
 * (1 of 7) lose to bigger siblings because their own average is mostly noise.
 * With `prior`, a playlist with fewer than `under` heard members is scored
 * against its own members *plus* `strength` virtual members at its family's
 * sound (the heard members of the other playlists whose names name the same
 * genre family, family.mjs playlistFamilies), so the borrowed part shrinks as
 * its own members arrive and is gone at `under`. A playlist whose name names
 * no genre (family `own:…`) has no family to borrow from.
 *
 * A small playlist with no siblings (Dancehall, alone in its family) can still
 * borrow from what its *name* means to the ear: the sound model was trained on
 * hundreds of named styles (core/sources/audio-vocab.mjs), so the account's
 * own heard tracks that the model itself hears as that genre (at least
 * `namedShare` of their mapped style weight inside the genre's lineage) give
 * the genre a sound, whether or not they were ever filed. With both, the two
 * are averaged. Nothing is trained: an average of pretrained embeddings of
 * this account's own tracks (SMARTER-GENRES §3).
 *
 *   under     heard members below which a playlist borrows
 *   strength  virtual members at the family's sound
 *   minOwn    own heard members it needs before it is judged at all, with a
 *             family to lean on (without one, MIN_AUDIO_MEMBERS as before)
 *   minFamily heard members the family's other playlists must have between them
 *   namedShare share of a track's mapped style weight that must name the genre
 *   minNamed  tracks the ear must hear as the genre before the name lends a sound
 *
 * Off unless a Score run chose it (gate.mjs priorChoice), like `near` and `centres`.
 */
export const PRIOR_DEFAULT = Object.freeze({ under: 12, strength: 4, minOwn: 3, minFamily: 10, namedShare: 0.3, minNamed: 5 });

/** Share of a style list's mapped weight whose concept falls inside `genre`'s lineage. */
export function namedShareOf(styles, genre) {
  let all = 0, inside = 0;
  for (const h of styleHints(styles ?? [])) {
    if (h.reliability < 1) continue;
    all += h.p;
    if (lineageOf(h.concept).includes(genre)) inside += h.p;
  }
  return all > 0 ? inside / all : 0;
}

/**
 * The sound the ear gives a genre's name: unit average of the heard tracks it
 * hears as that genre, weighted by how much. `skip` (a Score fold) is left
 * out, so a held-out track never lends its own sound. Null below `minNamed`.
 */
export function namedSound(index, genres, { skip = null, namedShare = PRIOR_DEFAULT.namedShare, minNamed = PRIOR_DEFAULT.minNamed } = {}) {
  if (!index?.size || !genres?.length) return null;
  let sum = null, n = 0;
  for (const [id, row] of index) {
    if (skip?.has(id) || !row?.emb) continue;
    const w = Math.max(...genres.map(g => namedShareOf(row.styles, g)));
    if (!(w >= namedShare)) continue;
    sum ??= new Float64Array(row.emb.length);
    for (let i = 0; i < sum.length; i++) sum[i] += w * row.emb[i];
    n++;
  }
  return n >= minNamed ? { centroid: unit(sum), n } : null;
}

/**
 * Give each small profile its family's sound, in place. `families` is
 * destination id → family key (family.mjs playlistFamilies). The family's
 * sound is the unit average of every heard member of its *other* playlists
 * (track-weighted, so one big sibling counts for what it holds), scaled by
 * `strength` and kept on the profile as `prior`.
 */
export function addPriors(profiles, families, opts = {}) {
  const o = { ...PRIOR_DEFAULT, ...opts };
  if (!(families instanceof Map) || !profiles?.size) return 0;
  // Each small playlist's own genres (from its name), for the named sound; one lookup per genre set.
  const named = o.named instanceof Map && o.index?.size ? o.named : null;
  const namedMemo = new Map();
  const namedOf = pid => {
    const gs = named?.get(pid);
    if (!gs?.length) return null;
    const key = [...gs].sort().join('|');
    if (!namedMemo.has(key)) namedMemo.set(key, namedSound(o.index, gs, o));
    return namedMemo.get(key);
  };
  const famSum = new Map(), famN = new Map();
  for (const [pid, prof] of profiles) {
    const f = families.get(pid);
    if (!f || String(f).startsWith('own:') || !prof?.sum) continue;
    const s = famSum.get(f) ?? famSum.set(f, new Float64Array(prof.sum.length)).get(f);
    for (let i = 0; i < s.length; i++) s[i] += prof.sum[i];
    famN.set(f, (famN.get(f) ?? 0) + prof.members);
  }
  let n = 0;
  for (const [pid, prof] of profiles) {
    if (!prof?.sum || prof.members >= o.under) continue;
    const f = families.get(pid);
    const fam = famSum.has(f) && famN.get(f) - prof.members >= o.minFamily
      ? unit(Float64Array.from(famSum.get(f), (v, i) => v - prof.sum[i])) : null;
    const nm = namedOf(pid)?.centroid ?? null;
    const u = fam && nm ? unit(Float64Array.from(fam, (v, i) => v + nm[i])) : (fam ?? nm);
    if (!u) continue;
    prof.prior = Float64Array.from(u, v => v * o.strength);
    prof.priorFrom = fam && nm ? 'both' : fam ? 'family' : 'name';
    n++;
  }
  return n;
}

/** A profile's centroid with its family's sound mixed in, worked out once per membership. */
function priorCentroid(prof) {
  if (prof._pc && prof._pcN === prof.members && prof._pcS === prof.sum) return prof._pc;
  const s = Float64Array.from(prof.sum, (v, i) => v + prof.prior[i]);
  const c = unit(s);
  Object.defineProperties(prof, { _pc: { value: c, writable: true, configurable: true, enumerable: false },
    _pcN: { value: prof.members, writable: true, configurable: true, enumerable: false },
    _pcS: { value: prof.sum, writable: true, configurable: true, enumerable: false } });
  return c;
}

/**
 * Several sounds in one playlist (BUILD-8 B1, SOUND-ENGINE B2): a big mixed
 * playlist like Alt/Indie can hold two or three sounds, and its one average
 * sits between them, near none. `centres` finds those sounds among its heard
 * members and scores a track against the nearest one as well as the average.
 *
 *   minMembers  only playlists with at least this many heard members are split
 *   maxK        at most this many sounds
 *   minCluster  every sound needs at least this many members
 *   minSil      mean silhouette (cosine) the split must reach, or it stays one sound
 *   mix         score = (1 - mix) * average + mix * nearest sound
 *   cap         at most this many members are compared pairwise (evenly picked by id)
 *
 * Off unless a Score run chose it (gate.mjs centresChoice), like `near`.
 */
export const CENTRES_DEFAULT = Object.freeze({ minMembers: 16, maxK: 4, minCluster: 4, minSil: 0.1, mix: 0.5, cap: 200 });

/**
 * Spherical k-means on unit embeddings, k = 2..maxK, k chosen by mean
 * silhouette. Deterministic: members are taken in id order, the first seed is
 * the member nearest the average and each next seed the member farthest from
 * the seeds so far. Returns `{ k, sil, centres, sizes }` for the best split
 * that clears `minSil` and `minCluster`, or null when the playlist is one sound.
 */
export function soundClusters(ids, index, opts = {}) {
  const o = { ...CENTRES_DEFAULT, ...opts };
  let list = [...ids].filter(id => index.get(id)?.emb).sort();
  if (list.length < o.minMembers || list.length < 2 * o.minCluster) return null;
  if (list.length > o.cap) { const step = list.length / o.cap; list = Array.from({ length: o.cap }, (_, i) => list[Math.floor(i * step)]); }
  const X = list.map(id => index.get(id).emb), n = X.length;
  const S = Array.from({ length: n }, () => new Float32Array(n));
  for (let i = 0; i < n; i++) { S[i][i] = 1; for (let j = i + 1; j < n; j++) { const d = dot(X[i], X[j]); S[i][j] = d; S[j][i] = d; } }
  const dim = X[0].length;
  const mean = new Float64Array(dim);
  for (const x of X) for (let i = 0; i < dim; i++) mean[i] += x[i];
  const mu = unit(mean);
  if (!mu) return null;
  let best = null;
  for (let k = 2; k <= o.maxK; k++) {
    if (n < k * o.minCluster) break;
    // Farthest-point seeds, by member index.
    const seeds = [X.reduce((b, x, i) => (dot(x, mu) > dot(X[b], mu) ? i : b), 0)];
    while (seeds.length < k) {
      let far = -1, farD = Infinity;
      for (let i = 0; i < n; i++) { if (seeds.includes(i)) continue; const near = Math.max(...seeds.map(s => S[i][s])); if (near < farD) { farD = near; far = i; } }
      seeds.push(far);
    }
    let centres = seeds.map(i => X[i]);
    let label = new Int32Array(n);
    for (let it = 0; it < 10; it++) {
      let moved = false;
      for (let i = 0; i < n; i++) {
        let b = 0, bd = -Infinity;
        for (let c = 0; c < k; c++) { const d = dot(X[i], centres[c]); if (d > bd) { bd = d; b = c; } }
        if (label[i] !== b || it === 0) { moved = moved || label[i] !== b; label[i] = b; }
      }
      const sums = Array.from({ length: k }, () => new Float64Array(dim));
      for (let i = 0; i < n; i++) { const s = sums[label[i]]; for (let d = 0; d < dim; d++) s[d] += X[i][d]; }
      const next = sums.map((s, c) => unit(s) ?? centres[c]);
      centres = next;
      if (!moved && it > 0) break;
    }
    const sizes = Array.from({ length: k }, (_, c) => label.reduce((a, l) => a + (l === c), 0));
    if (Math.min(...sizes) < o.minCluster) continue;
    // Mean silhouette with cosine distance 1 - sim, from the pairwise matrix.
    let total = 0;
    for (let i = 0; i < n; i++) {
      const sum = new Float64Array(k);
      for (let j = 0; j < n; j++) if (j !== i) sum[label[j]] += 1 - S[i][j];
      const own = label[i], a = sizes[own] > 1 ? sum[own] / (sizes[own] - 1) : 0;
      let b = Infinity;
      for (let c = 0; c < k; c++) if (c !== own) b = Math.min(b, sum[c] / sizes[c]);
      const m = Math.max(a, b);
      total += m > 0 ? (b - a) / m : 0;
    }
    const sil = total / n;
    if (!best || sil > best.sil) best = { k, sil, centres, sizes };
  }
  if (!best || best.sil < o.minSil) return null;
  return { k: best.k, sil: +best.sil.toFixed(4), centres: best.centres, sizes: best.sizes };
}

/** A destination-like thing → its member ids. Space destinations carry `trackIds`. */
function memberIdsOf(d) {
  if (d?.trackIds) return d.trackIds;
  if (Array.isArray(d?.tracks)) return d.tracks;
  return null;
}

/**
 * Every destination's sound profile, worked out once — the audio half of a
 * space. WP-E2 attaches the result as `space.audio`; this module never edits
 * the space it reads.
 *
 * `destinations` may be a whole space (its `.destinations` Map is used), that
 * Map itself, or an array of playlists `{ id, tracks }`. Using the space's own
 * destinations is the intended path: they are already filtered for mirrors,
 * `targets` and `skip`, so audio judges exactly the buckets the rest of the
 * engine does. `skip` is honoured again here for the raw-playlist path.
 *
 * Profiles below `minMembers` are kept (a UI can say "3 of 12 analysed") but
 * score null in `audioScores`.
 *
 * @returns {{ index: Map, profiles: Map<string, object>, size: number, version: string, minMembers: number }}
 *          `size` counts destinations with enough analysed members to judge.
 */
export function buildAudioProfiles(destinations, index, { skip = null, minMembers = MIN_AUDIO_MEMBERS, near = null, centres = null, prior = null } = {}) {
  const profiles = new Map();
  let size = 0;
  if (index?.size) {
    const src = destinations?.destinations ?? destinations;
    const list = src instanceof Map ? src.values() : (src ?? []);
    for (const d of list) {
      if (!d?.id) continue;
      const prof = audioProfileOf(memberIdsOf(d) ?? [], index, { skip });
      if (!prof) continue;
      // Several sounds (B1): found once per build, only for big enough playlists.
      if (centres && prof.centroid) {
        const cl = soundClusters(prof.ids, index, centres);
        if (cl) prof.centres = cl;
      }
      profiles.set(d.id, prof);
      if (prof.members >= minMembers && prof.centroid) size++;
    }
    // Small playlists borrow their family's sound (S2): only once a Score run picked it.
    if (prior?.families) addPriors(profiles, prior.families, { ...prior, index, skip: prior.skip ?? skip });
  }
  return { index: index ?? new Map(), profiles, size, version: AUDIO_COMPONENT_VERSION, minMembers,
           ...(near && near.mix > 0 ? { near: { k: near.k, mix: near.mix } } : {}),
           ...(centres && centres.mix > 0 ? { centres: { mix: centres.mix } } : {}),
           ...(prior?.families ? { prior: { under: prior.under ?? PRIOR_DEFAULT.under, minOwn: prior.minOwn ?? PRIOR_DEFAULT.minOwn } } : {}) };
}

/**
 * Nearest members (docs/review/ENGINE-REVIEW.md layer 1): a playlist that holds
 * two or three sounds has an average that sits between them, so a track can be
 * close to half its members and far from the centroid. With `near` the score
 * mixes the centroid cosine with the mean cosine to the `k` closest members:
 * `(1 - mix) * centroid + mix * mean(top k)`. Without `near` (or `mix` 0, or no
 * members to compare) it is the centroid cosine unchanged.
 *
 * @param {number} centroid   cosine to the playlist's centroid
 * @param {number[]} sims     cosines to the playlist's other heard members
 * @param {{k: number, mix: number}|null} near
 */
export function nearMix(centroid, sims, near) {
  if (!near || !(near.mix > 0) || !sims?.length) return centroid;
  const k = Math.max(1, Math.min(near.k | 0 || 1, sims.length));
  const top = [...sims].sort((a, b) => b - a).slice(0, k);
  const mean = top.reduce((a, b) => a + b, 0) / top.length;
  return (1 - near.mix) * centroid + near.mix * mean;
}

/** The nearest-members setting the Score arm measures and the page uses once Score picks it. */
export const NEAR_DEFAULT = Object.freeze({ k: 5, mix: 0.3 });

/**
 * Sound scores for one track: destination id → cosine to that destination's
 * centroid, or null for a destination with fewer than `minMembers` analysed
 * members (null, never 0: "can't judge" is not "sounds wrong").
 *
 * Returns null outright — as `bridgeScores` does — when the space has no audio
 * or the track has not been heard, so the caller adds nothing to `parts` and
 * the placement is byte-identical to one without this module.
 *
 * `space` is a space carrying `.audio` (from `buildAudioProfiles`), or that
 * audio object itself.
 *
 * `leaveOneOut: true` scores a track against each playlist it is itself an
 * analysed member of with itself removed (`profileWithout`), and re-applies
 * the `minMembers` floor to what remains. Off by default to match the other
 * components, which only leave a track out when the space was built with
 * `skip`; turn it on when grading the engine against tracks already filed
 * without rebuilding profiles per fold.
 *
 * @returns {Map<string, number|null> | null}
 */
export function audioScores(track, space, { leaveOneOut = false, minMembers = null } = {}) {
  const audio = space?.audio ?? (space?.profiles instanceof Map ? space : null);
  if (!audio?.index?.size || !audio.profiles?.size) return null;
  const id = idOf(track);
  const row = id ? audio.index.get(id) : null;
  if (!row) return null;
  const floor = minMembers ?? audio.minMembers ?? MIN_AUDIO_MEMBERS;

  const near = audio.near ?? null;
  // Nearest members: each other heard member's cosine, worked out once per
  // track (one dot per heard track), never the track's own.
  const simOf = near ? new Map() : null;
  const sim = mid => {
    if (!simOf.has(mid)) { const r = audio.index.get(mid); simOf.set(mid, r ? dot(row.emb, r.emb) : null); }
    return simOf.get(mid);
  };
  const prior = audio.prior ?? null;
  const out = new Map();
  for (const [destId, base] of audio.profiles) {
    const prof = leaveOneOut ? profileWithout(base, id, audio.index) : base;
    // S2: a small playlist with a family leans on the family's sound, and is judged from fewer members.
    const lean = !!(prior && prof?.prior && prof.members < prior.under);
    if (!(prof?.centroid && prof.members >= (lean ? Math.min(prior.minOwn, floor) : floor))) { out.set(destId, null); continue; }
    let c = dot(row.emb, lean ? (priorCentroid(prof) ?? prof.centroid) : prof.centroid);
    // Several sounds (B1): the nearest of them counts too. Not on the
    // leave-one-out path, whose sounds would still hold the track itself.
    if (audio.centres && prof.centres && !leaveOneOut) {
      let m = -Infinity;
      for (const ctr of prof.centres.centres) { const v = dot(row.emb, ctr); if (v > m) m = v; }
      c = (1 - audio.centres.mix) * c + audio.centres.mix * m;
    }
    if (!near) { out.set(destId, +c.toFixed(6)); continue; }
    const sims = [];
    for (const mid of prof.ids) if (mid !== id) { const v = sim(mid); if (v != null) sims.push(v); }
    out.set(destId, +nearMix(c, sims, near).toFixed(6));
  }
  return out;
}
