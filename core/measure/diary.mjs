// The listening diary: real play counts, kept on this device.
//
// Spotify's Web API has no play counts. `/me/player/recently-played` returns
// only the last 50 plays, so a count needs the page to keep each batch it sees
// and add them up over time. That is all this is: every batch the page reads is
// merged in, a play is counted once (by its `played_at` and track id), and the
// totals per track grow from there. Nothing leaves the browser and nothing is
// pooled across accounts (docs/SMARTER-GENRES-PLAN.md §3).
//
// The shape, stored under the IndexedDB key 'listening_diary':
//
//   { v: 1,
//     newest: ms,            // played_at of the newest play kept, 0 when empty
//     since:  ms,            // played_at of the oldest play ever kept
//     gaps:   n,             // reads where plays may have been missed (more than
//                            //   50 since the last read): counts are a floor
//     plays:  [{ at, id, ctx }],   // newest last; ctx: playlist id or null
//     tracks: { [id]: { name, artists: [{ id, name }], album, n, first, last } } }
//
// `plays` is capped at MAX_PLAYS (oldest go first), but `tracks[id].n` keeps
// the all-time count, so a capped diary still answers "played most ever".
// Pure functions only: the page's web/app/diary.js does the reading and
// storing, and test/diary.test.mjs checks these.

export const DIARY_VERSION = 1;
/** Plays kept with their time. At ~40 bytes each, about 1 MB at the cap:
 *  years of listening for most people. */
export const MAX_PLAYS = 25000;
export const DIARY_DAY_MS = 24 * 60 * 60 * 1000;

/** An empty diary. */
export function emptyDiary() {
  return { v: DIARY_VERSION, newest: 0, since: 0, gaps: 0, plays: [], tracks: {} };
}

/** A stored value back as a diary, or an empty one if it is not a diary. */
export function validDiary(d) {
  if (!d || d.v !== DIARY_VERSION || !Array.isArray(d.plays) || !d.tracks || typeof d.tracks !== 'object') return emptyDiary();
  return d;
}

const ctxId = c => (c?.type === 'playlist' && typeof c.uri === 'string') ? c.uri.split(':').pop() || null : null;

/**
 * Merge one recently-played answer's `items` into a diary. Returns a new diary
 * and how many plays were new; the input is not changed. A play already kept
 * (same time and track) is skipped, and so is anything without a track id or a
 * readable time. Order of `items` does not matter.
 */
export function mergePlays(diary, items, { max = MAX_PLAYS } = {}) {
  const d = validDiary(diary);
  const seen = new Set();
  // Only plays at or after the newest kept can be duplicates of kept ones.
  for (let i = d.plays.length - 1; i >= 0 && d.plays[i].at >= d.newest; i--) seen.add(`${d.plays[i].at}|${d.plays[i].id}`);
  const fresh = [];
  for (const it of Array.isArray(items) ? items : []) {
    const t = it?.track, at = Date.parse(it?.played_at);
    if (!t?.id || !Number.isFinite(at)) continue;
    if (at < d.newest) continue;                  // older than what is kept: already counted
    const k = `${at}|${t.id}`;
    if (seen.has(k)) continue;
    seen.add(k);
    fresh.push({ at, id: t.id, ctx: ctxId(it.context), t });
  }
  if (!fresh.length) return { diary: d, added: 0 };
  fresh.sort((a, b) => a.at - b.at);

  const tracks = { ...d.tracks };
  for (const p of fresh) {
    const was = tracks[p.id];
    tracks[p.id] = {
      name: p.t.name ?? was?.name ?? '',
      artists: (p.t.artists ?? []).map(a => ({ id: a?.id ?? null, name: a?.name ?? '' })),
      album: p.t.album?.name ?? was?.album ?? '',
      n: (was?.n ?? 0) + 1,
      first: was?.first ?? p.at,
      last: Math.max(was?.last ?? 0, p.at),
    };
  }
  // A full batch (50) whose oldest play is newer than the last kept one means
  // plays in between were never seen: the counts are a floor from here.
  const gap = d.newest > 0 && fresh.length >= 50 && fresh[0].at > d.newest ? 1 : 0;
  let plays = d.plays.concat(fresh.map(({ at, id, ctx }) => ({ at, id, ctx })));
  if (plays.length > max) plays = plays.slice(plays.length - max);
  return {
    diary: { v: DIARY_VERSION, newest: plays[plays.length - 1].at, since: d.since || fresh[0].at,
             gaps: d.gaps + gap, plays, tracks },
    added: fresh.length,
  };
}

/**
 * Plays per track id as a Map. With `sinceMs`, only plays at or after that
 * time (from the timed list); without it, the all-time counts.
 */
export function playCounts(diary, { sinceMs = null } = {}) {
  const d = validDiary(diary), out = new Map();
  if (sinceMs == null) {
    for (const [id, t] of Object.entries(d.tracks)) if (t?.n > 0) out.set(id, t.n);
    return out;
  }
  for (let i = d.plays.length - 1; i >= 0; i--) {
    const p = d.plays[i];
    if (p.at < sinceMs) break;
    out.set(p.id, (out.get(p.id) ?? 0) + 1);
  }
  return out;
}

/** Plays per playlist id (where Spotify said the play came from a playlist). */
export function playlistCounts(diary, { sinceMs = null } = {}) {
  const d = validDiary(diary), out = new Map();
  for (let i = d.plays.length - 1; i >= 0; i--) {
    const p = d.plays[i];
    if (sinceMs != null && p.at < sinceMs) break;
    if (p.ctx) out.set(p.ctx, (out.get(p.ctx) ?? 0) + 1);
  }
  return out;
}

/** The `n` most played tracks, as [{ id, plays, name, artists, album, last }], most first. */
export function topPlayed(diary, { sinceMs = null, n = 20 } = {}) {
  const d = validDiary(diary);
  return [...playCounts(d, { sinceMs })]
    .map(([id, plays]) => ({ id, plays, ...(d.tracks[id] ?? {}) }))
    .sort((a, b) => b.plays - a.plays || (b.last ?? 0) - (a.last ?? 0) || a.id.localeCompare(b.id))
    .slice(0, n)
    .map(({ id, plays, name = '', artists = [], album = '', last = 0 }) => ({ id, plays, name, artists, album, last }));
}

/** Track ids not played since `sinceMs` among `ids` (e.g. liked songs): the forgotten ones. */
export function notPlayedSince(diary, ids, sinceMs) {
  const d = validDiary(diary);
  return (ids ?? []).filter(id => !((d.tracks[id]?.last ?? 0) >= sinceMs));
}

/** A one-line summary for Settings: plays kept, distinct tracks, and since when. */
export function diarySummary(diary) {
  const d = validDiary(diary);
  return { plays: d.plays.length, total: Object.values(d.tracks).reduce((s, t) => s + (t?.n ?? 0), 0),
           tracks: Object.keys(d.tracks).length, since: d.since || null, gaps: d.gaps };
}

/** Plays in the window before the diary is used for listening weights: below
 *  this, Spotify's own last 50 plays say as much. */
export const DIARY_MIN_PLAYS = 50;
/** The weight recently-played carries today (0.6 a play, 50 plays), kept as the
 *  diary's total so it reorders who counts most without outweighing the
 *  top-artist windows. */
export const DIARY_BUDGET = 30;

/**
 * Listening weights from the diary's plays since `sinceMs`, by artist name and
 * by track id, in total `budget` each and shared out by real play counts.
 * Null when the window holds fewer than `min` plays (use recently-played as before).
 */
export function diaryRecentWeights(diary, { sinceMs, budget = DIARY_BUDGET, min = DIARY_MIN_PLAYS } = {}) {
  const d = validDiary(diary);
  const counts = playCounts(d, { sinceMs });
  const total = [...counts.values()].reduce((s, n) => s + n, 0);
  if (total < min) return null;
  const per = budget / total, artists = new Map(), tracks = new Map();
  for (const [id, n] of counts) {
    tracks.set(id, n * per);
    for (const a of d.tracks[id]?.artists ?? []) if (a?.name) artists.set(a.name, (artists.get(a.name) ?? 0) + n * per);
  }
  return { artists, tracks, plays: total };
}
