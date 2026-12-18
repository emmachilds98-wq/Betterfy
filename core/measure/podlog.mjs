// The podcast diary: minutes by the day you listened, from Spotify alone.
//
// Spotify's Web API has no podcast history: recently-played leaves episodes
// out, and there is no top shows list. What it does give is each episode's
// resume point (how far you got, or that you finished it). One look at those
// says how much of each episode you have heard, but not when. Two looks a day
// apart say how much you heard in between: that difference is listening by the
// day it happened. So the page reads the resume points of the shows you follow
// about once a day, and this keeps the differences.
//
// For the time before the first look, the first look's positions stand in,
// counted for the episodes released in the window (a close floor: a replay
// counts once, and the date is the episode's).
//
// The shape, stored under the IndexedDB key 'podcast_log':
//
//   { v: 1,
//     first: ms,            // the first look, 0 before any
//     last:  ms,            // the latest look
//     shows: { [showId]: { name, by, art } },
//     eps:   { [epId]: { s: showId, at: release ms, dur, b: heard at first sight, h: heard at the last look } },
//     days:  { 'YYYY-MM-DD': { [showId]: ms heard that day } } }
//
// Pure functions only: web/app/topsongs.js reads Spotify and stores the result.

export const PODLOG_VERSION = 1;
export const PODLOG_KEEP_DAYS = 400;
const DAY = 24 * 60 * 60 * 1000;
const dayKey = ms => new Date(ms).toISOString().slice(0, 10);

export function podlogEmpty() { return { v: PODLOG_VERSION, first: 0, last: 0, shows: {}, eps: {}, days: {} }; }
export function podlogValid(l) {
  return l && l.v === PODLOG_VERSION && l.eps && l.days && l.shows ? l : podlogEmpty();
}

/**
 * Add one look. `shows`: [{ id, name, by, art, eps: [{ id, at, dur, heard }] }]
 * as read now, at time `now`. Returns a new log; the input is not changed.
 *
 *  - A show seen for the first time sets its episodes' starting point (b);
 *    nothing it already had counts as listening since the last look.
 *  - In a show already followed, an episode's growth since the last look is
 *    listening done since then; an episode new to the log counts whole.
 *  - A position that went back (a replay started over) counts nothing now and
 *    its growth from there counts later.
 *  - Listening since the last look is put on the days in between, evenly, so a
 *    week away from the page does not land on one day.
 */
export function podlogMerge(log, shows, now) {
  const l = podlogValid(log);
  const next = { v: PODLOG_VERSION, first: l.first || now, last: now, shows: { ...l.shows }, eps: { ...l.eps },
    days: Object.fromEntries(Object.entries(l.days).map(([d, m]) => [d, { ...m }])) };
  const since = l.last || now;
  const add = (showId, ms) => {
    if (!(ms > 0)) return;
    const from = Math.max(since, now - 60 * DAY), n = Math.max(1, Math.ceil((now - from) / DAY));
    for (let i = 0; i < n; i++) {
      const d = dayKey(n === 1 ? now : from + (i + 0.5) * ((now - from) / n));
      const m = next.days[d] ?? (next.days[d] = {});
      m[showId] = (m[showId] ?? 0) + ms / n;
    }
  };
  for (const s of shows ?? []) {
    if (!s?.id) continue;
    const known = !!l.shows[s.id];
    next.shows[s.id] = { name: s.name ?? '', by: s.by ?? '', art: s.art ?? null };
    for (const e of s.eps ?? []) {
      if (!e?.id || !(e.heard >= 0)) continue;
      const was = l.eps[e.id];
      if (!was) {
        if (!(e.heard > 0)) continue;
        next.eps[e.id] = { s: s.id, at: e.at, dur: e.dur, b: known ? 0 : e.heard, h: e.heard };
        if (known) add(s.id, e.heard);
      } else {
        next.eps[e.id] = { ...was, at: e.at ?? was.at, dur: e.dur ?? was.dur, h: e.heard };
        if (e.heard > was.h) add(s.id, e.heard - was.h);
      }
    }
  }
  const cut = dayKey(now - PODLOG_KEEP_DAYS * DAY);
  for (const d of Object.keys(next.days)) if (d < cut) delete next.days[d];
  return next;
}

/**
 * Shows ranked by minutes heard since `sinceMs`: listening the log saw happen
 * on days in the window, plus, when the window starts before the first look,
 * what the first look found in episodes released in the window.
 * Returns [{ show, ms, logged, eps }] with ms > 0, most first, at most `n`.
 */
export function podlogRank(log, { sinceMs, n = 20 } = {}) {
  const l = podlogValid(log);
  const per = new Map();
  const get = id => per.get(id) ?? per.set(id, { ms: 0, logged: 0, eps: new Set() }).get(id);
  const from = dayKey(sinceMs);
  for (const [d, m] of Object.entries(l.days)) if (d >= from) for (const [id, ms] of Object.entries(m)) { const x = get(id); x.ms += ms; x.logged += ms; }
  for (const [epId, e] of Object.entries(l.eps)) {
    if ((e.h > 0) && (e.at >= sinceMs || e.h > e.b)) get(e.s).eps.add(epId);
    if (l.first && sinceMs < l.first && e.b > 0 && e.at >= sinceMs) get(e.s).ms += e.b;
  }
  return [...per].filter(([, x]) => x.ms > 0)
    .map(([id, x]) => ({ show: { id, ...(l.shows[id] ?? { name: '', by: '', art: null }) }, ms: x.ms, logged: x.logged, eps: x.eps.size }))
    .sort((a, b) => b.ms - a.ms || a.show.name.localeCompare(b.show.name)).slice(0, n);
}
