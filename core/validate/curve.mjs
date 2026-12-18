// @bundle engine BetterfyCurve 217
// Learning curve (BUILD-8 A3): how much would hearing more tracks help?
//
// The Score run's held-out tracks, scored with sound as File files them, while
// only a share of the heard tracks is kept (25%, 50%, 75%, all of them). Same
// tracks, same folds, same engine at every step; the only thing that changes
// is how many tracks the ear has heard. So the slope at the top of the curve
// answers the question BUILD-8 §4.1 says must come before any model package:
// is the lever more listening (cheap) or a better ear (expensive)?
//
// Which tracks are kept is a hash of the track id, not random, so each step
// holds every track of the step below it and two runs give the same curve.
// Nothing is fitted and nothing leaves the account; the result is counts.
import { placementAccuracy, audioOptions } from './loo.mjs';

export const CURVE_VERSION = '1.0.0';
export const CURVE_SHARES = Object.freeze([0.25, 0.5, 0.75, 1]);
/** Points of top-1 per 100 more heard tracks at or above which hearing more is the lever. */
export const LEVER_STEEP = 1;
/** Below this the curve is flat: hearing more will not move it, so the ear or the playlists are the limit. */
export const LEVER_FLAT = 0.25;
/** Fewest heard tracks before a curve is worth reading. */
export const CURVE_MIN_HEARD = 40;

/** Stable 0..9999 bucket for a track id (FNV-1a, as foldOf), independent of the folds. */
export function shareBucket(id) {
  let h = 0x811c9dc5;
  const s = 'curve:' + String(id);
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h % 10000;
}

/** The heard index thinned to `share` of its tracks. Keeps the learner options as given. */
export function thinAudio(opts, share) {
  if (!opts?.index) return null;
  const cut = Math.round(share * 10000);
  const index = share >= 1 ? opts.index : new Map([...opts.index].filter(([id]) => shareBucket(id) < cut));
  return { ...opts, index };
}

/** Points of top-1 per 100 heard tracks between two curve points, or null. */
function slope(a, b) {
  if (!a || !b || a.top1 == null || b.top1 == null || b.heard <= a.heard) return null;
  return +(((b.top1 - a.top1) * 100) / (b.heard - a.heard) * 100).toFixed(2);
}

/**
 * @param lib   the library, as placementAccuracy takes it
 * @param opts  placementAccuracy's options; `audio` is required
 * @returns {{ version, scored, heard, points: [{ share, heard, top1, top3 }],
 *             perHundred, lever: 'hear-more'|'small'|'flat'|null, why? }}
 */
export function learningCurve(lib, { audio = null, shares = CURVE_SHARES, limit = 300, ...rest } = {}) {
  const base = audioOptions(audio);
  if (!base?.index?.size) return { version: CURVE_VERSION, scored: 0, heard: 0, points: [], perHundred: null, lever: null, why: 'nothing heard yet' };
  const points = [];
  let scored = 0;
  for (const share of [...shares].sort((a, b) => a - b)) {
    const thin = thinAudio(base, share);
    const r = placementAccuracy(lib, { ...rest, limit, audio: thin, collect: false, fitParts: false, sources: false, bridge: null });
    const s = r?.withAudio ?? null;
    scored = r?.scored ?? scored;
    points.push({ share, heard: thin.index.size,
                  top1: s?.top1 ?? null, top3: s?.top3 ?? null });
  }
  const heard = base.index.size;
  if (heard < CURVE_MIN_HEARD) return { version: CURVE_VERSION, scored, heard, points, perHundred: null, lever: null, why: `only ${heard} tracks heard` };
  // The top half of the curve: what the last tracks heard added, which is the
  // best guess at what the next ones would.
  const top = points[points.length - 1], mid = points.find(p => p.share >= 0.5) ?? points[0];
  const perHundred = slope(mid, top);
  const lever = perHundred == null ? null : perHundred >= LEVER_STEEP ? 'hear-more' : perHundred < LEVER_FLAT ? 'flat' : 'small';
  return { version: CURVE_VERSION, scored, heard, points, perHundred, lever };
}

/** The Score report's line. `pc` formats a 0..1 share. */
export function curveLine(c, pc = x => Math.round(x * 100) + '%') {
  if (!c) return null;
  if (!c.points?.length || c.why) return `Learning curve: ${c.why ?? 'not measured'}`;
  const pts = c.points.map(p => `${Math.round(p.share * 100)}% heard ${p.top1 == null ? '-' : pc(p.top1)}`).join(', ');
  if (c.perHundred == null) return `Learning curve: ${pts}`;
  const n = Math.abs(c.perHundred) < 0.05 ? '0' : c.perHundred.toFixed(1);
  const say = c.lever === 'hear-more' ? 'hearing more is the lever'
    : c.lever === 'flat' ? 'hearing more will not move it, so the ear or the playlists are the limit'
    : 'hearing more helps a little';
  return `Learning curve: ${pts} (top-1 with sound, ${c.scored} tracks). Another 100 heard tracks would add about ${n} points: ${say}`;
}
