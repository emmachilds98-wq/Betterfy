// The audio gate: may sound change a suggestion on this account yet?
//
// docs/AUDIO-BUILD-PLAN.md §0.7 and WP-E2, from the handoff (issue #53):
// audio earns a say in filing only once the account's own library shows
//
//   1. at least +5 points top-1 on tracks by never-filed artists (the case
//      sound exists for: nobody has filed those artists yet, so the artist
//      graph has nothing to say), and
//   2. no loss overall.
//
// Both read from one `placementAccuracy(lib, { audio })` run, which scores
// every track twice on the same folds, so the difference is sound and nothing
// else. The bar was set before anyone saw a number, the same one the bridge
// was held to (`bridgeVerdict` on the page). It is meant to be able to fail;
// failing leaves audio shown but display-only, which is a result, not a bug
// (plan §6).
//
// Pure: no clock, no storage. A caller keeps the verdict next to the run it
// came from and passes `useAudio: audioInUse(verdict)` to `placements`.
import { calibrationReport } from '../intrinsic/calibrate.mjs';

export const GATE_VERSION = '1.0.0';

export const GATE = {
  /** Top-1 lift on never-filed artists that counts as earning it. */
  minLift: 0.05,
  /** Fewer never-filed tracks than this cannot show a 5-point lift from noise. */
  minNeverFiled: 20,
  /** And fewer of them heard than this means sound never really got a hearing. */
  minHeardNeverFiled: 10,
};

/** Rounding slack: rates arrive at 4 decimal places. */
const EPS = 1e-9;

const pts = x => `${x >= 0 ? '+' : '−'}${Math.abs(Math.round(x * 1000) / 10)} points`;

/**
 * Read a `placementAccuracy` result that was run with `audio`.
 *
 * `pass` is true, false, or null for "can't tell yet" (no audio, or too few
 * tracks to judge on). Only `true` lets sound change suggestions. `reason` is
 * a stable code for tests and storage; `text` is for people.
 *
 * @returns {{ pass: boolean|null, reason: string, lift: number|null, overall: number|null,
 *             neverFiled: number, heard: number, heardNeverFiled: number, text: string,
 *             bar: object, version: string }}
 */
export function audioGate(acc, opts = {}) {
  const bar = { ...GATE, ...opts };
  const w = acc?.withAudio;
  const nf = acc?.neverFiled;
  const out = (pass, reason, text, extra = {}) => ({
    pass, reason, text, lift: null, overall: null,
    neverFiled: nf?.scored ?? 0, heard: w?.heard ?? 0, heardNeverFiled: w?.heardNeverFiled ?? 0,
    bar, version: GATE_VERSION, ...extra,
  });

  if (!w || !nf) return out(null, 'NOT_RUN', 'Scored without sound, so there is nothing to compare.');
  if (!w.heard) return out(null, 'NOTHING_HEARD', 'None of the scored tracks has been listened to yet.');

  const lift = (w.neverFiled?.top1 ?? 0) - (nf.top1 ?? 0);
  const overall = (w.top1 ?? 0) - (acc.top1 ?? 0);
  const nums = { lift: +lift.toFixed(4), overall: +overall.toFixed(4) };

  if (nf.scored < bar.minNeverFiled) {
    return out(null, 'TOO_FEW_NEVER_FILED',
      `Only ${nf.scored} of the scored tracks are by artists not yet in a genre playlist, too few to judge it on.`, nums);
  }
  if ((w.heardNeverFiled ?? 0) < bar.minHeardNeverFiled) {
    return out(null, 'TOO_FEW_HEARD',
      `Only ${w.heardNeverFiled ?? 0} tracks by never-filed artists have been listened to so far, too few to judge it on.`, nums);
  }
  if (overall < -EPS) {
    return out(false, 'COSTS_OVERALL',
      `It changes never-filed artists by ${pts(lift)} but costs ${pts(overall)} overall, so it stays display-only.`, nums);
  }
  if (lift + EPS < bar.minLift) {
    return out(false, 'NOT_ENOUGH_LIFT',
      `Not enough lift on never-filed artists (${pts(lift)}; the bar is ${pts(bar.minLift)}), so it stays display-only.`, nums);
  }
  return out(true, 'PASS',
    `${pts(lift)} on tracks by artists you hadn't filed in a genre playlist yet, and ${pts(overall)} overall.`, nums);
}

/** The one question a caller asks: may `placements` use sound? Only a pass says yes. */
export const audioInUse = verdict => verdict?.pass === true;

/**
 * Both halves of a run through calibrate.mjs: how sure the engine may be
 * without sound and with it, each checked on tracks it was not fitted on.
 * Needs a run with `collect: true`. Null halves when there are no rows.
 */
export function audioCalibration(acc, opts = {}) {
  const without = acc?.rows?.length ? calibrationReport(acc.rows, opts) : null;
  const withAudio = acc?.withAudio?.rows?.length ? calibrationReport(acc.withAudio.rows, opts) : null;
  return { without, withAudio };
}

/**
 * WP-C1: which ear may place tracks, read from one Score run that also scored
 * the other ears (`placementAccuracy(lib, { audio: { records, arms: ['maest', 'both'] } })`).
 *
 * The first ear (EffNet, Option B) is the default and stays it unless another
 * arm, on the same run, both
 *   1. passes the same gate against no sound at all (`audioGate`), and
 *   2. beats the first ear: at least `minLiftOverFirst` more top-1 on
 *      never-filed artists, and no loss overall, against the first ear's arm.
 * The second bar is set before any of the owner's numbers exist, like the
 * first: a second ear that only ties is a 90 MB download for nothing. Among
 * arms that clear both, the larger never-filed top-1 wins, then 'maest' (one
 * model) over 'both' on a tie.
 *
 * Returns `{ ear, gate, reason, text, vsFirst }`: `gate` is the verdict for the
 * chosen ear, so `useAudio: audioInUse(choice.gate)` is the same question as
 * before. Without arms it is `{ ear: 'effnet', gate: withAudio.gate }`, exactly
 * what the page used until now.
 */
export const EAR_GATE = Object.freeze({ minLiftOverFirst: 0.02 });

export function earChoice(acc, opts = {}) {
  const bar = { ...EAR_GATE, ...opts };
  const w = acc?.withAudio ?? null;
  const first = w?.gate ?? (w ? audioGate(acc) : null);
  const keep = (reason, text, vsFirst = {}) => ({ ear: 'effnet', gate: first, reason, text, vsFirst, bar });
  // 'near' is the first ear scored another way, not an ear: nearChoice reads it.
  const arms = w?.arms ? Object.entries(w.arms).filter(([ear]) => ear !== 'near' && ear !== 'centres' && ear !== 'prior') : [];
  if (!arms.length) return keep('NO_ARMS', 'Only the first ear was scored.');

  const vsFirst = {};
  let best = null;
  for (const [ear, a] of arms) {
    const lift = (a.neverFiled?.top1 ?? 0) - (w.neverFiled?.top1 ?? 0);
    const overall = (a.top1 ?? 0) - (w.top1 ?? 0);
    const beats = a.gate?.pass === true && lift + EPS >= bar.minLiftOverFirst && overall >= -EPS;
    vsFirst[ear] = { lift: +lift.toFixed(4), overall: +overall.toFixed(4), passes: a.gate?.pass ?? null, beats };
    if (!beats) continue;
    const score = a.neverFiled?.top1 ?? 0;
    if (!best || score > best.score + EPS || (Math.abs(score - best.score) <= EPS && ear === 'maest'))
      best = { ear, score, gate: a.gate };
  }
  if (!best) {
    const undecided = arms.some(([, a]) => a.gate?.pass == null);
    return keep(undecided ? 'ARMS_UNDECIDED' : 'FIRST_EAR_KEPT',
      undecided ? 'Too few tracks heard by the second ear to judge it yet, so the first ear stays.'
        : 'The second ear did not beat the first on your library, so the first ear stays.', vsFirst);
  }
  const v = vsFirst[best.ear];
  return { ear: best.ear, gate: best.gate, reason: 'SECOND_EAR', vsFirst, bar,
           text: `${best.ear === 'maest' ? 'The second ear' : 'Both ears together'} ${pts(v.lift)} on never-filed artists over the first ear, ${pts(v.overall)} overall.` };
}

/**
 * Nearest members (docs/review/ENGINE-REVIEW.md layer 1): may the first ear's
 * score mix in the playlist's closest heard members (core/intrinsic/audio.mjs
 * nearMix)? Read from the `near` arm of one Score run, against the first ear
 * on the same tracks. The bar was set before the owner's numbers:
 *   1. the arm passes the same gate against no sound at all, and
 *   2. at least `minLift` more top-1 overall, and no loss on never-filed
 *      artists (a placement change that only moves already-filed artists).
 * Returns `{ use, reason, text, lift, neverFiled, bar }`.
 */
export const NEAR_GATE = Object.freeze({ minLift: 0.02 });

export function nearChoice(acc, opts = {}) {
  const bar = { ...NEAR_GATE, ...opts };
  const w = acc?.withAudio ?? null, a = w?.arms?.near ?? null;
  if (!a) return { use: false, reason: 'NO_ARM', text: 'Nearest tracks were not scored.', bar };
  const lift = (a.top1 ?? 0) - (w.top1 ?? 0);
  const nf = (a.neverFiled?.top1 ?? 0) - (w.neverFiled?.top1 ?? 0);
  const out = { lift: +lift.toFixed(4), neverFiled: +nf.toFixed(4), bar };
  if (a.gate?.pass == null) return { ...out, use: false, reason: 'UNDECIDED', text: 'Too few tracks heard to judge nearest tracks yet.' };
  const use = a.gate.pass === true && lift + EPS >= bar.minLift && nf >= -EPS;
  return { ...out, use, reason: use ? 'NEAR_USED' : 'NEAR_NOT_USED',
           text: `Comparing with each playlist's nearest tracks: ${pts(lift)} overall, ${pts(nf)} on never-filed artists — ${use ? 'used' : 'not used'}.` };
}

/**
 * Several sounds per playlist (BUILD-8 B1): may the first ear score a track
 * against the nearest sound of a big mixed playlist, not only its average?
 * Read from the `centres` arm of one Score run. The bar was set before the
 * owner's numbers (BUILD-8 B1: +5 recall where it applies, no loss elsewhere):
 *   1. the arm passes the same gate against no sound at all,
 *   2. at least `minTracks` held-out tracks sit in a playlist it split,
 *   3. top-1 on those tracks at least `minLift` above the first ear on the same tracks,
 *   4. no more than `maxLoss` lost overall or on never-filed artists.
 * Returns `{ use, reason, text, lift, overall, neverFiled, tracks, splits, bar }`.
 */
export const CENTRES_GATE = Object.freeze({ minLift: 0.05, minTracks: 20, maxLoss: 0.005 });

export function centresChoice(acc, opts = {}) {
  const bar = { ...CENTRES_GATE, ...opts };
  const w = acc?.withAudio ?? null, a = w?.arms?.centres ?? null;
  if (!a) return { use: false, reason: 'NO_ARM', text: 'Several sounds per playlist were not scored.', bar };
  const splits = a.splits ?? [];
  const tracks = a.split?.scored ?? 0;
  const lift = (a.split?.top1 ?? 0) - (a.splitBase?.top1 ?? 0);
  const overall = (a.top1 ?? 0) - (w.top1 ?? 0);
  const nf = (a.neverFiled?.top1 ?? 0) - (w.neverFiled?.top1 ?? 0);
  const out = { lift: +lift.toFixed(4), overall: +overall.toFixed(4), neverFiled: +nf.toFixed(4), tracks, splits, bar };
  if (!splits.length) return { ...out, use: false, reason: 'NO_SPLITS', text: 'No playlist holds several distinct sounds.' };
  if (a.gate?.pass == null || tracks < bar.minTracks)
    return { ...out, use: false, reason: 'UNDECIDED', text: `Several sounds per playlist: only ${tracks} held-out tracks in a split playlist, ${bar.minTracks} needed to judge.` };
  const use = a.gate.pass === true && lift + EPS >= bar.minLift && overall >= -bar.maxLoss - EPS && nf >= -bar.maxLoss - EPS;
  return { ...out, use, reason: use ? 'CENTRES_USED' : 'CENTRES_NOT_USED',
           text: `Scoring mixed playlists by their nearest sound: ${pts(lift)} on ${tracks} tracks in them, ${pts(overall)} overall — ${use ? 'used' : 'not used'}.` };
}

/**
 * Small playlists borrow a sound (BUILD-8 S2): may a playlist with under a
 * dozen heard members lean on its family's sound, or on what its name means
 * to the ear? Read from the `prior` arm of one Score run. The bar was set
 * before the owner's numbers (BUILD-8 S2: +10 recall on the small group,
 * pooled, no top-1 loss on the other playlists):
 *   1. the arm passes the same gate against no sound at all,
 *   2. at least `minTracks` held-out tracks belong to a playlist that borrowed,
 *   3. recall on them (that playlist named first) at least `minLift`
 *      above the first ear on the same tracks,
 *   4. top-1 on every other track, and on never-filed artists, no more than `maxLoss` lower.
 * Returns `{ use, reason, text, lift, rest, neverFiled, tracks, borrowed, bar }`.
 */
export const PRIOR_GATE = Object.freeze({ minLift: 0.10, minTracks: 15, maxLoss: 0.005 });

export function priorChoice(acc, opts = {}) {
  const bar = { ...PRIOR_GATE, ...opts };
  const w = acc?.withAudio ?? null, a = w?.arms?.prior ?? null;
  if (!a) return { use: false, reason: 'NO_ARM', text: 'Small playlists borrowing a sound were not scored.', bar };
  const borrowed = a.borrowed ?? [];
  const tracks = a.small?.scored ?? 0;
  const lift = (a.small?.top1 ?? 0) - (a.smallBase?.top1 ?? 0);
  const rest = (a.rest?.top1 ?? 0) - (a.restBase?.top1 ?? 0);
  const nf = (a.neverFiled?.top1 ?? 0) - (w.neverFiled?.top1 ?? 0);
  const out = { lift: +lift.toFixed(4), rest: +rest.toFixed(4), neverFiled: +nf.toFixed(4), tracks, borrowed, bar };
  if (!borrowed.length) return { ...out, use: false, reason: 'NO_SMALL', text: 'No small playlist had a family or a genre name to borrow a sound from.' };
  if (a.gate?.pass == null || tracks < bar.minTracks)
    return { ...out, use: false, reason: 'UNDECIDED', text: `Small playlists borrowing a sound: only ${tracks} held-out tracks in them, ${bar.minTracks} needed to judge.` };
  const use = a.gate.pass === true && lift + EPS >= bar.minLift && rest >= -bar.maxLoss - EPS && nf >= -bar.maxLoss - EPS;
  return { ...out, use, reason: use ? 'PRIOR_USED' : 'PRIOR_NOT_USED',
           text: `Small playlists borrowing their family's or name's sound: ${pts(lift)} recall on ${tracks} tracks in them, ${pts(rest)} on the rest — ${use ? 'used' : 'not used'}.` };
}
