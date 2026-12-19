// @bundle screens engine 30
/* The Engine screen (docs/archive/BUILD-5-PLAN.md A4): an ES module, not a page script.
 * It touches nothing outside `ctx` (see web/README.md, "Screen modules"); the
 * ctx for it is built by SCREEN_CTX.engine in web/app/screens.js. The long
 * jobs (learn, score, the similar-artist lookups) stay in web/app/engine.js,
 * which this screen calls through ctx. */
import { weakWords, FIX_WORDS } from '../../core/review/weakwords.mjs';

/**
 * Phase 0's question, answered from one run: does the bridge lift tracks by
 * artists never filed in a genre playlist by at least 5 points, without
 * costing anything overall? The bar is the plan's (§7), set before anyone saw
 * a number. Null when there is nothing to judge.
 */
export function bridgeVerdict(v) {
  const w = v?.mine?.withBridge, nf = v?.mine?.neverFiled;
  if (!w || !nf) return null;
  const lift = (w.neverFiled.top1 ?? 0) - (nf.top1 ?? 0);
  const overall = (w.top1 ?? 0) - (v.mine.top1 ?? 0);
  const pts = x => `${x >= 0 ? '+' : '−'}${Math.abs(Math.round(x * 1000) / 10)} points`;
  if (nf.scored < 20) return { pass: null, lift, overall,
    text: `Only ${nf.scored} of the scored tracks are by artists not yet in a genre playlist — too few to judge it on.` };
  if (overall < 0) return { pass: false, lift, overall,
    text: `It helps never-filed artists by ${pts(lift)} but costs ${pts(overall)} overall, so it stays off.` };
  if (lift >= 0.05) return { pass: true, lift, overall,
    text: `${pts(lift)} on tracks by artists you hadn't filed in a genre playlist yet, and ${pts(overall)} overall.` };
  return { pass: false, lift, overall,
    text: `Not enough lift on never-filed artists (${pts(lift)}; the bar is +5 points), so it stays off.` };
}

/** One track's checked answer, for the comparison's "this engine" column. */
export function decisionHtml(d, esc) {
  const names = d.playlists.map(x => `<b>${esc(x.name)}</b>`);
  if (d.kind === 'confident') return `${names[0]} <span class="tag ok">confident</span>`;
  if (d.kind === 'choose' && names.length === 1) return `${names[0]} <span class="tag">probably</span>`;
  if (d.kind === 'choose') return `${names.join(' or ')} <span class="tag warn">pick one</span>`;
  return '<i>not sure</i>';
}

/** One line per calibration, for the pasteable summary. */
function calibLine(label, rep, pc) {
  const c = rep?.checked;
  if (!c?.n) return null;
  const conf = (rep.cal?.tau != null || rep.cal?.byLevel || rep.cal?.pockets) && c.confidentN
    ? `confident ${pc(c.confidentShare)} of tracks, right ${pc(c.confidentRight)}` : 'confident: none earned yet';
  return `${label}: ${conf}; short list ${pc(c.chooseShare)} (avg ${c.chooseSize ?? '—'}), held it ${pc(c.chooseContains)}; `
    + `not sure ${pc(c.unsureShare)}${rep.holds === true ? '; holds' : rep.holds === false ? "; doesn't hold yet" : ''}`;
}

/** Family first (ENGINE-REVIEW layer 3): the Score line. Counts and rates only. */
export function familyLine(f, pc) {
  const sure = f.sure?.confidentN ? `family confident on ${pc(f.sure.confidentShare)} of tracks, right ${pc(f.sure.confidentRight)}`
    : 'family confident: none earned yet';
  // Build 8 I1: say which bar it cleared; the reason in words when neither.
  const verdict = f.use ? (f.by === 'confident' ? 'used where it is confident' : 'used')
    : `not used (${f.why ?? 'family top-1 under 85%'})`;
  return `Family first (${f.families} families): family top-1 ${pc(f.family)}, right playlist inside the right family ${pc(f.within)} `
    + `(flat top-1 ${pc(f.flat)}, ${f.n} tracks); ${sure} — ${verdict}`;
}

/** Package 4: "Sure when sources agree", from a calibration report's `agree`
 *  (core/intrinsic/calibrate.mjs). Empty when the run had no levels. */
export function agreeText(a, p) {
  if (!a) return '';
  if (!a.use) return `<b>Sure when sources agree:</b> not used yet (${a.why ?? 'not enough held-out cards'}). Sure still needs the margin alone.`;
  return `<b>Sure when sources agree:</b> ${p(a.share)} of cards, right ${p(a.right)} of ${a.n} held out. `
    + `Sure overall (by margin or agreement): ${p(a.sure?.share)}, right ${p(a.sure?.right)}.`
    + (a.share < 0.25 ? ' That is under a quarter of cards so far.' : '');
}

/** "How sure it is", checked on tracks the thresholds were not fitted on. */
function calibCard(p, calib) {
  const c = calib;
  if (!c?.base?.checked?.n) return '';
  const k = c.base.checked, earned = c.base.cal?.tau != null && k.confidentN > 0;
  const verdict = c.base.holds === true
    ? `<b>Holds.</b> When it said "confident" it was right ${p(k.confidentRight)} of the time, on tracks those thresholds were never fitted on. The target is ${p(c.base.target)}.`
    : c.base.holds === false
    ? `<b>Doesn't hold yet.</b> "Confident" was right ${p(k.confidentRight)} on tracks it hadn't been fitted on, short of the ${p(c.base.target)} it has to mean, so read those as "probably".`
    : `<b>Nothing is sure enough to call confident yet.</b> No score level was right ${p(c.base.target)} of the time on enough of your tracks. More filed tracks per playlist, or a stronger signal, would change that. The short lists are where it helps for now.`;
  const b = c.bridge?.checked;
  return `<h3 class="eng-h3">How sure it is, checked</h3>
    <p class="why">Fitted on half of the tracks above and checked on the other half, then swapped, so these
      numbers come from tracks it wasn't tuned on. Each track gets one of three answers; the share of
      tracks given each is on the right.</p>
    <div class="facts eng-mt10">
      ${earned ? `<div><span><b>Confident</b>: names one playlist</span><b class="mono">${p(k.confidentShare)}</b></div>
      <div><span>…and was right</span><b class="mono">${p(k.confidentRight)}</b></div>` : ''}
      <div><span><b>Short list</b>, ${k.chooseSize == null ? '—' : k.chooseSize.toFixed(1)} playlists on average</span><b class="mono">${p(k.chooseShare)}</b></div>
      <div><span>…and the right one was in it</span><b class="mono">${p(k.chooseContains)}</b></div>
      <div><span><b>Not sure</b>, and says so instead of guessing</span><b class="mono">${p(k.unsureShare)}</b></div>
      ${b?.n ? `<hr><div><span>With similar artists: short list / not sure</span><b class="mono">${p(b.chooseShare)} / ${p(b.unsureShare)}</b></div>
      ${c.bridge.cal?.tau != null && b.confidentN ? `<div><span>…confident, and right</span><b class="mono">${p(b.confidentShare)}, ${p(b.confidentRight)}</b></div>` : ''}` : ''}
    </div>
    <p class="why eng-mt12">${verdict}</p>
    ${(c.audio?.agree ?? c.base?.agree) ? `<p class="why eng-mt8" id="agreeLine">${agreeText(c.audio?.agree ?? c.base.agree, p)}</p>` : ''}`;
}

/** The with/without comparison on the score card. Empty when there is none. */
function bridgeCard(v, p, esc) {
  if (!v || v.error) return '';
  if (v.bridgeOff) return '';
  const w = v.mine?.withBridge;
  if (!w) return v.bridgeErr ? `<p class="why eng-mt14">Similar artists couldn't be looked up
    (${esc(v.bridgeErr)}), so this was scored without them.</p>` : '';
  const nf = v.mine.neverFiled, c = w.coverage ?? {}, verdict = bridgeVerdict(v);
  return `<h3 class="eng-h3">Adding similar artists</h3>
    <p class="why">Deezer's "fans also like" and ListenBrainz's listening sessions say who sits near each artist.
      They never name a genre: only where <b>you</b> filed those neighbours counts. Same tracks, same folds as above.</p>
    <div class="facts eng-mt10">
      <div><span><b>With similar artists</b> — right first time</span><b class="mono">${p(w.top1)}</b></div>
      <div><span>…without</span><b class="mono">${p(v.mine.top1)}</b></div>
      <hr>
      <div><span>Tracks by artists not in any genre playlist yet</span><b class="mono">${nf.scored.toLocaleString()}</b></div>
      <div><span>…right first time, with similar artists</span><b class="mono">${p(w.neverFiled.top1)}</b></div>
      <div><span>…without</span><b class="mono">${p(nf.top1)}</b></div>
      <hr>
      <div><span>Artists looked up</span><b class="mono">${(c.asked ?? 0).toLocaleString()}</b></div>
      <div><span>…with neighbours in your library</span><b class="mono">${(c.withNeighbours ?? 0).toLocaleString()}</b></div>
      <div><span>Tracks it had a say on</span><b class="mono">${w.judged.toLocaleString()}</b></div>
      ${v.bridgeStats?.quota ? `<p>Deezer asked the app to slow down partway, so some artists weren't looked up this time.
        Running it again later picks up where it stopped.</p>` : ''}
    </div>
    ${verdict ? `<p class="why eng-mt12"><b>${verdict.pass === true ? 'Helps.' : verdict.pass === false ? 'Not yet.' : 'Undecided.'}</b>
      ${esc(verdict.text)}</p>` : ''}`;
}

/**
 * Sound against the same folds (WP-E2). Empty until a run was given audio
 * records. The verdict is the engine's own (core/validate/gate.mjs), carried
 * on the run: until it passes, sound is shown here and changes no suggestion.
 */
/**
 * One metric as a pair of bars, without sound and with it, on the same scale
 * (UI-BUILD-PLAN §2.9). `line` draws the gate's bar on the with-sound track:
 * where with-sound has to reach for this metric to count as earning it.
 */
function pairBars(esc, label, without, withSound, p, line = null, names = ['without', 'with sound']) {
  if (without == null || withSound == null) return '';
  const clamp = x => Math.max(0, Math.min(1, x));
  const d = Math.round((withSound - without) * 1000) / 10;
  const delta = d === 0 ? 'level' : `${d > 0 ? '+' : '−'}${Math.abs(d)} points`;
  const met = line ? withSound + 1e-9 >= line.at : null;
  // SVG attributes rather than an inline style (DESIGN-PLAN L5): the bar's length and the gate's place.
  const pct = x => (clamp(x) * 100).toFixed(2);
  const bar = (x, extra = '') => `<svg class="trk-svg" aria-hidden="true" focusable="false"><rect class="trk-v" x="0" y="0" height="100%" width="${pct(x)}%" rx="5"></rect>${extra}</svg>`;
  return `<div class="pair" role="img" aria-label="${esc(label)}: ${p(without)} ${esc(names[0])}, ${p(withSound)} ${esc(names[1])}${
      line ? `; ${esc(line.label)} at ${p(line.at)}` : ''}">
    <div class="pair-h"><span>${esc(label)}</span><span class="pair-d mono ${d > 0 ? 'up' : d < 0 ? 'down' : ''}">${delta}</span></div>
    <div class="pbar"><span class="pl">${esc(names[0])}</span><span class="trk">${bar(without)}</span><b class="mono">${p(without)}</b></div>
    <div class="pbar with"><span class="pl">${esc(names[1])}</span><span class="trk">${bar(withSound, line ? `<line class="gate${met ? ' met' : ''}" x1="${pct(line.at)}%" x2="${pct(line.at)}%" y1="-4" y2="14"><title>${esc(line.label)}</title></line>` : '')}</span><b class="mono">${p(withSound)}</b></div>
  </div>`;
}

export function audioCard(v, p, esc, maestScoreText) {
  const w = v && !v.error ? v.mine?.withAudio : null;
  if (!w) return '';
  const nf = v.mine.neverFiled, g = w.gate ?? {};
  const lift = g.bar?.minLift ?? 0.05;
  const liftPts = Math.round(lift * 100);
  const tone = g.pass === true ? 'ok' : g.pass === false ? 'warn' : 'idle';
  return `<div class="sndscore">
    <h3 class="eng-h3">Adding how it sounds</h3>
    <p class="why">Each playlist's sound is learned from the tracks you filed there that have been listened to.
      A track never hears itself: same tracks, same folds as above.</p>
    <div class="pairs">
      ${pairBars(esc, 'Right first time, every scored track', v.mine.top1, w.top1, p,
        v.mine.top1 != null ? { at: v.mine.top1, label: 'no loss overall' } : null)}
      ${pairBars(esc, 'Right first time, artists not in any genre playlist yet',
        nf.top1, w.neverFiled?.top1, p, nf.top1 != null ? { at: nf.top1 + lift, label: `+${liftPts} points` } : null)}
    </div>
    <p class="gateline"><s class="gate" aria-hidden="true"></s><span>The bar it has to clear: <b>+${liftPts} points</b> right first
      time on never-filed artists, and no loss overall. ${w.soundFirst
        ? 'The File screen leads with sound for heard tracks either way (your call); this is how that measures up on your own filing.'
        : 'Below it, sound is shown but changes no suggestion.'}</span></p>
    <div class="facts eng-mt10">
      <div><span>Tracks by artists not in any genre playlist yet</span><b class="mono">${nf.scored.toLocaleString()}</b></div>
      <div><span>Scored tracks listened to</span><b class="mono">${w.heard.toLocaleString()} of ${v.mine.scored.toLocaleString()}</b></div>
      <div><span>…of them by never-filed artists</span><b class="mono">${w.heardNeverFiled.toLocaleString()}</b></div>
      <div><span>Top answers sound changed</span><b class="mono">${w.changed.toLocaleString()}</b></div>
    </div>
    <p class="why gateverdict eng-mt12"><span class="tag ${tone}">${g.pass === true ? 'passed' : g.pass === false ? 'not passed' : 'undecided'}</span>
      <b>${w.soundFirst
        ? (g.pass === true ? 'Helps.' : g.pass === false ? 'Not ahead of tags yet on your filing; sound still leads, by your call.' : 'Undecided; sound still leads, by your call.')
        : (g.pass === true ? 'Helps, so it now has a say.' : g.pass === false ? 'Not yet, so it only shows.' : 'Undecided, so it only shows.')}</b>
      ${esc(g.text ?? '')}</p>
    ${w.arms?.maest && maestScoreText ? `<p class="why eng-mt8" id="maestScore">${esc(maestScoreText(w))}</p>` : ''}
    ${w.nearChoice?.text ? `<p class="why eng-mt8" id="nearScore">${esc(w.nearChoice.text)}</p>` : ''}
    ${w.centresChoice?.text ? `<p class="why eng-mt8" id="centresScore">${esc(w.centresChoice.text)}</p>` : ''}
    ${w.priorChoice?.text ? `<p class="why eng-mt8" id="priorScore">${esc(w.priorChoice.text)}</p>` : ''}
    ${identifyHTML(v.identify, p, esc)}
  </div>`;
}

/** How well it names genres by sound, on tracks you've already filed (core/audio/identify.mjs). */
function identifyHTML(a, p, esc) {
  if (!a?.scored) return '';
  return `<h3 class="eng-h3">Naming genres by sound</h3>
    <p class="why">Each heard track in a genre playlist whose name says a genre, named from its sound with itself
      left out: the sound model's styles, the filed tracks it sounds most like, its artist's tags, and its tempo.</p>
    <div class="pairs">
      ${pairBars(esc, 'Genre right (Drum & Bass, House…)', a.modelOnly.genre, a.genre, p, null, ['model alone', 'with your library'])}
      ${pairBars(esc, 'Sub-genre right too (Jungle, Donk…)', a.modelOnly.specific, a.specific, p, null, ['model alone', 'with your library'])}
    </div>
    <div class="facts eng-mt10">
      <div><span>Tracks scored</span><b class="mono">${a.scored.toLocaleString()}</b></div>
      ${a.tempo != null ? `<div><span>Tempo fits the playlist's genre</span><b class="mono">${p(a.tempo)} of ${a.tempoJudged.toLocaleString()}</b></div>` : ''}
      ${a.bpm?.heard ? `<div><span>BPM known on</span><b class="mono">${p(a.bpm.known)} of ${a.bpm.heard.toLocaleString()} heard</b></div>` : ''}
      ${a.bpm?.deezer?.both ? `<div><span>BPM from Deezer</span><b class="mono">agrees on ${p(a.bpm.deezer.rate)} of ${a.bpm.deezer.both.toLocaleString()}</b></div>` : ''}
      ${a.bpm?.judged ? `<div><span>BPM inside its playlist's genre range</span><b class="mono">${p(a.bpm.inRangeRaw)} as read, ${p(a.bpm.inRangeShown)} as shown</b></div>` : ''}
      ${a.byGenre.map(g => `<div><span>${esc(g.name)}</span><b class="mono">${g.right} of ${g.n}</b></div>`).join('')}
    </div>`;
}

/** "Playlists it understands least": with the engine that places, each one's
 *  reason and fix (core/intrinsic/weak.mjs, via engineCalibrate); before that
 *  has run, the engine-alone list as it always was. */
export function weakCard(v, LIB, p, esc) {
  const names = new Map((LIB?.playlists ?? []).map(x => [x.id, x.name]));
  const nameOf = id => names.get(id) ?? id;
  if (Array.isArray(v?.weak)) {
    if (!v.weak.length) return `<h3 class="eng-h3">Playlists it understands least</h3>
      <p class="why">None: every genre playlist with enough scored tracks is offered in the top three at least half the time.</p>`;
    return `<h3 class="eng-h3">Playlists it understands least</h3>
      <p class="why">How often each one was offered in the top three, for tracks that really are in it, by the engine that files
        (sound and similar artists included). With the likeliest reason and what would fix it. Nothing changes without a tap.</p>
      <div class="rows eng-mt10" id="weakRows">${v.weak.map(d => { const w = weakWords(d, nameOf);
        return `<div class="row"><div class="main"><div class="ttl">${esc(nameOf(d.id))} <span class="sub">· ${p(d.inTop3)} of ${d.n} scored</span></div>
          <div class="sub">${esc(w.why)} ${esc(w.fix)}</div></div><span class="tag ${d.fix === 'none' || d.fix === 'wait' ? 'ok' : 'warn'}">${esc(FIX_WORDS[d.fix] ?? d.fix)}</span></div>`; }).join('')}
      </div>`;
  }
  return weakBuckets(v, LIB).length ? `<h3 class="eng-h3">Playlists it understands least</h3>
      <p class="why">How often each one was even offered in the top three, for tracks that really are in it.
        Low here means the engine has no real idea what that playlist is for.</p>
      <div class="facts eng-mt10">${weakBuckets(v, LIB).map(b =>
        `<div><span>${esc(b.name)} <span class="sub">· ${b.n} tracks</span></span><b class="mono">${p(b.inTop3)}</b></div>`).join('')}
      </div>` : '';
}
/** The playlists the engine understands least: offered in its top three least
 *  often for tracks that really are in them. Five or more tracks, so one odd
 *  record cannot put a playlist on the list by itself. */
export function weakBuckets(v, LIB, n = 5) {
  const names = new Map((LIB?.playlists ?? []).map(p => [p.id, p.name]));
  return (v?.mine?.playlists ?? [])
    .filter(b => b.n >= 5 && b.inTop3 != null)
    .slice(0, n)                       // already sorted weakest first
    .map(b => ({ ...b, name: names.get(b.id) ?? b.id }));
}

/**
 * The score as plain text, to paste into a message.
 *
 * Deliberately carries no track or artist names — only counts, rates and the
 * names of the user's own weakest playlists — so pasting it somewhere shares
 * how the engine did, not what the library holds beyond that.
 */
export function summary({ ENG, LIB, maestScoreText, measureLines, TUNE, tuneBlock, hearingLines }, log) {
  const v = ENG.val, r = ENG.rung;
  if (!v || v.error) return '';
  const pc = x => x == null ? '—' : Math.round(x * 100) + '%';
  const lines = [
    `Betterfy engine score — build __BUILD__`,
    `Library: ${LIB.playlists.length} playlists, ${(LIB.liked ?? []).length} liked songs`,
    r ? `Rung: ${r.name} — ${r.reason}` : null,
    r ? `Destinations ${r.destinations}, artists with neighbours ${r.artistsConnected}, in 2+ playlists ${pc(r.connectedShare)}` : null,
    `This engine: top-1 ${pc(v.mine.top1)}, top-3 ${pc(v.mine.top3)} (${v.mine.scored} tracks)`,
    ...weightsLines(v, pc),
    v.base ? `Today's engine: top-1 ${pc(v.base.top1)}, top-3 ${pc(v.base.top3)}${v.base.noAnswer ? `, no tags for ${v.base.noAnswer}` : ''}`
           : `Today's engine: not scored (no tag data loaded)`,
    v.mine.declined ? `Declined: ${v.mine.declined}, of which would have been right: ${v.mine.declinedWouldHaveBeenRight ?? 0}` : null,
    // The old list, on the engine alone, kept so a paste compares with the last one;
    // then the same question asked of the engine that places, with each one's reason.
    weakBuckets(v, LIB).length ? `Weakest (engine alone): ${weakBuckets(v, LIB).map(b => `${b.name} ${pc(b.inTop3)} of ${b.n}`).join('; ')}` : null,
    v.weakLine || null,
    ENG.pairs?.length ? `Can't tell apart: ${ENG.pairs.length} pair${ENG.pairs.length === 1 ? '' : 's'}` : null,
    v.mine.neverFiled ? `Never-filed artists: ${v.mine.neverFiled.scored} tracks, top-1 ${pc(v.mine.neverFiled.top1)}` : null,
    v.wikidataKnows ? `Wikidata knows ${v.wikidataKnows.pct}%${Number.isFinite(v.wikidataKnows.was) ? ` (was ${v.wikidataKnows.was}%)` : ''} of your artists`
      + (v.wikidataKnows.musicbrainz ? `; MusicBrainz genres for ${v.wikidataKnows.musicbrainz}` : '') : null,
    ...bridgeLines(v, pc),
    ...blendLines(v, pc),
    ...audioLines(v, pc, maestScoreText, id => LIB?.playlists?.find(p => p.id === id)?.name ?? null),
    ...routeLines(v, pc),
    calibLine('How sure', ENG.calib?.base, pc),
    calibLine('How sure, with similar artists', ENG.calib?.bridge, pc),
    calibLine('How sure, with sound', ENG.calib?.audio, pc),
    ...(v.family ? [familyLine(v.family, pc)] : []),
    v.confusionLine || null,
    ...(v.moodLine ? [v.moodLine] : []),
    ...(v.agreeLine ? [v.agreeLine] : []),
    ...(v.pocketsLine ? [v.pocketsLine] : []),
    ...(v.pairsLine ? [v.pairsLine] : []),
    fillLine(v.fill, pc),
    teachLine(v.teach, pc),
    onlineLine(v.online, pc),
    situationLine(v, pc),
    tempoRangeLine(v.tempoRange, pc),
    // BUILD-8 A3; the engine bundle holds it (importing it here would inline the engine into the page).
    globalThis.BetterfyCurve?.curveLine(v.curve, pc) ?? null,
    ...(log && measureLines ? measureLines(log) : []),
    ...(hearingLines ? hearingLines() : []),
    `Took ${(v.ms / 1000).toFixed(1)}s ${v.where === 'worker' ? 'in the background' : 'on the page'}`,
  ];
  if (TUNE?.res && tuneBlock) lines.push('', tuneBlock(TUNE.res));
  return lines.filter(Boolean).join('\n');
}

/** The first ENG_ROWS_SHOWN rows of "What it would do differently", the rest folded away:
 *  every row of the backlog made this screen over ten thousand pixels tall on a phone. */
const ENG_ROWS_SHOWN = 8;
function engRows(rows, one) {
  const head = rows.slice(0, ENG_ROWS_SHOWN).map(one).join('');
  const rest = rows.slice(ENG_ROWS_SHOWN);
  return rest.length ? `${head}<details class="engmore"><summary class="b sm">Show the other ${rest.length}</summary>${rest.map(one).join('')}</details>` : head;
}

/** Fill this playlist's gate (BUILD-6 F2, M4): hidden tracks found again in a playlist's top 10. Counts only. */
export function fillLine(f, pc) {
  if (!f || f.recall == null) return null;
  return `Fill this playlist: recall@10 ${pc(f.recall)} over ${f.playlists} playlists (random ${pc(f.random)}, bar ${pc(f.bar)}) — ${
    f.pass ? 'shown in Library' : 'off (behind a flag)'}`;
}
function fillRow(f, p) {
  if (!f || f.recall == null) return '';
  return `<div class="fillscore"><span><b>Fill this playlist</b> — hidden tracks back in the top 10 <span class="sub">· ${f.playlists} playlists, random ${p(f.random)}, needs ${p(f.bar)}${
    f.pass ? '' : ', so it stays off'}</span></span><b class="mono">${p(f.recall)}</b></div>`;
}

/** The teach questions' gate (BUILD-6 SG): 20 simulated answers on a hidden fold of your own filing. */
export function teachLine(t, pc) {
  if (!t) return null;
  if (t.before == null) return `Teach questions: off (${t.why})`;
  return `Teach questions${t.sound ? " (with sound)" : ""}: top-1 ${pc(t.before)} -> ${pc(t.after)} after ${t.asked} simulated answers, ${t.scored} hidden tracks — ${
    t.pass ? 'shown on File' : `off (${t.why})`}`;
}
/** E1: the Score's folds replayed in order, each tap learnt at once (core/validate/online.mjs). */
export function onlineLine(o, pc) {
  if (!o?.scored) return null;
  return `Learning from each tap: top-1 ${pc(o.static.top1)} -> ${pc(o.online.top1)} on ${o.scored} filed tracks replayed in order (${
    o.repeat.scored} by an artist filed earlier: ${pc(o.repeat.static.top1)} -> ${pc(o.repeat.online.top1)})`;
}
/** E2: one weight per situation, measured beside the one fit and used by nothing yet. */
export function situationLine(v, pc) {
  const s = v?.weights?.situations, b = v?.blend?.bySituation;
  const parts = [];
  if (s?.fitted?.top1 != null) parts.push(`engine ${pc(s.one.top1)} -> ${pc(s.fitted.top1)} (never-filed ${pc(s.neverFiled.one)} -> ${pc(s.neverFiled.top1)})`);
  if (b?.top1 != null && v.blend?.top1 != null) parts.push(`with tags ${pc(v.blend.top1)} -> ${pc(b.top1)} (never-filed ${pc(v.blend.neverFiled?.top1)} -> ${pc(b.neverFiled?.top1)})`);
  if (!parts.length) return null;
  const beats = !!(s?.beats || b?.beatsOne);
  return `Weights per situation (filed artist / never filed): ${parts.join('; ')} — ${beats ? 'ahead, not used yet' : 'not ahead, not used'}`;
}
/** E3: each playlist's own tempo range as evidence, measured with and without; display-only unless it clears the bar. */
export function tempoRangeLine(t, pc) {
  if (!t || t.off == null) return null;
  return `Tempo range: top-1 ${pc(t.off)} -> ${pc(t.on)} on ${t.scored} heard tracks (${t.points >= 0 ? '+' : ''}${t.points} points; weakest five playlists ${t.weakest >= 0 ? '+' : ''}${t.weakest} tracks) — ${
    t.pass ? 'ahead on this library, not applied yet' : 'not ahead, shown in Library only'}`;
}
function teachRow(t, p) {
  if (!t || t.before == null) return '';
  return `<div class="fillscore"><span><b>Teach questions</b> — right first time after 20 answers <span class="sub">· was ${p(t.before)}${
    t.pass ? ', so File asks them' : ', not enough better, so they stay off'}</span></span><b class="mono">${p(t.after)}</b></div>`;
}

/** "×4" for a multiplier, "off" for zero. */
const timesText = m => (m === 0 ? 'off' : `×${m}`);

/** The fitted weights as words: what each group was multiplied by. */
function multipliersText(m, withBridge) {
  if (!m) return '';
  const bits = [`artist graph ${timesText(m.graph)}`, `label ${timesText(m.registrant)}`, `record shape ${timesText(m.shape)}`];
  if (withBridge) bits.push(`similar artists ${timesText(m.bridge)}`);
  if (m.graphN) bits.push(`graph, wide playlists evened ${timesText(m.graphN)}`);
  return bits.join(', ');
}

/** The weight fit's part of the pasteable summary (core/validate/weights.mjs). */
function weightsLines(v, pc) {
  const f = v.weights;
  if (!f?.plain) return [];
  const line = (label, x, withBridge) => x ? `${label}: top-1 ${pc(x.fitted.top1)}, top-3 ${pc(x.fitted.top3)} `
    + `(default weights ${pc(x.default.top1)} / ${pc(x.default.top3)}); ${multipliersText(x.multipliers, withBridge)} — `
    + (x.use ? 'used' : 'not a point ahead, defaults kept') : null;
  return [
    line('This engine, weights fitted to your filing', f.plain, false),
    line('With similar artists, weights fitted', f.bridge, true),
  ].filter(Boolean);
}

/** The weight fit on the score card. Empty without one. */
function weightsCard(v, p, esc) {
  const f = v && !v.error ? v.weights : null;
  if (!f?.plain) return '';
  const names = ['default', 'fitted'];
  const one = (title, x, withBridge) => !x ? '' : `
    <div class="pairs">
      ${pairBars(esc, `${title} — right first time`, x.default.top1, x.fitted.top1, p, null, names)}
      ${pairBars(esc, `${title} — in the top three`, x.default.top3, x.fitted.top3, p, null, names)}
    </div>
    <p class="why eng-mt6"><span class="tag ${x.use ? 'ok' : 'idle'}">${x.use ? 'used' : 'not used'}</span>
      ${esc(multipliersText(x.multipliers, withBridge))}.</p>`;
  return `<h3 class="eng-h3">Weights fitted to your filing</h3>
    <p class="why">How much the artist graph, the label, the record's shape${f.bridge ? ' and similar artists' : ''} each
      count, chosen on four folds of your filed tracks and scored on the fifth, five times over — so "fitted" is on
      tracks the weights weren't tuned on. They're only used when that beats the defaults by a point.</p>
    ${one('This engine', f.plain, false)}
    ${one('With similar artists', f.bridge, true)}`;
}

/** The bridge's part of the pasteable summary. Counts and rates only. */
function bridgeLines(v, pc) {
  if (v.bridgeOff) return ['Similar artists: switched off'];
  if (v.bridgeErr && !v.mine.withBridge) return [`Similar artists: lookup failed (${v.bridgeErr})`];
  const w = v.mine.withBridge;
  if (!w) return [];
  const c = w.coverage ?? {}, st = v.bridgeStats ?? {}, verdict = bridgeVerdict(v);
  return [
    `With similar artists: top-1 ${pc(w.top1)}, top-3 ${pc(w.top3)} (weight ${w.weight})`,
    `Never-filed artists with similar artists: top-1 ${pc(w.neverFiled.top1)} (without ${pc(v.mine.neverFiled?.top1)})`,
    `Similar-artist coverage: ${c.asked ?? 0} artists looked up, Deezer ${c.deezer ?? 0}, ListenBrainz ${c.listenbrainz ?? 0}, `
      + `neighbours in library ${c.withNeighbours ?? 0}; had a say on ${w.judged} tracks`,
    st.failed || st.quota ? `Lookups that failed: ${st.failed ?? 0}${st.quota ? ', Deezer rate-limited the run' : ''}` : null,
    `Lookups took ${((v.bridgeMs ?? 0) / 1000).toFixed(1)}s${st.fromCache ? `, ${st.fromCache} remembered from before` : ''}`,
    verdict ? `Phase 0: ${verdict.pass === true ? 'PASS' : verdict.pass === false ? 'not yet' : 'undecided'} — ${verdict.text}` : null,
  ].filter(Boolean);
}

/** The blend's part of the pasteable summary (plan phase 1). Counts and rates only. */
function blendLines(v, pc) {
  const b = v.blend;
  if (!b) return v.base ? [] : ['Blended: not scored (no tag data loaded)'];
  const nf = b.neverFiled;
  const folds = Object.values(b.foldWeights ?? {}).join(', ');
  return [
    `Blended (tags ${b.weight} + this engine${b.withBridge ? ' with similar artists' : ''}${b.nativeFitted ? ', fitted weights' : ''}): top-1 ${pc(b.top1)}, top-3 ${pc(b.top3)}; `
      + `today's ${pc(b.tags.top1)} / ${pc(b.tags.top3)}, this engine ${pc(b.native.top1)} / ${pc(b.native.top3)} on the same ${b.scored} tracks`
      + (folds ? ` (weight per fold ${folds})` : ''),
    nf?.scored ? `Never-filed artists blended: top-1 ${pc(nf.top1)}, top-3 ${pc(nf.top3)} (today's ${pc(nf.tags.top1)}, `
      + `this engine ${pc(nf.native.top1)}; ${nf.scored} tracks)` : null,
    `Phase 1: ${blendVerdict(b).short}`,
  ].filter(Boolean);
}

/** S1 (docs/BUILD-7-PLAN.md): sound joins the blend, per situation. Each way a
 *  heard track's picks can be made, on the blend's own held-out tracks, and
 *  which one File uses. Counts and rates only. [] before a run that measured it. */
export const ROUTE_NAMES = Object.freeze({
  today: 'Sound leads on heard tracks (today’s File)',
  blend: 'Blend only',
  three: 'Tags + engine + sound blended',
  route: 'By situation (never-filed: sound leads; filed: blend)',
  route3: 'By situation (never-filed: sound leads; filed: three-way)',
});
export function routeLines(v, pc) {
  const r = v?.blend?.route;
  if (!r?.arms?.today) return [];
  const pts = x => `${x >= 0 ? '+' : ''}${Math.round(x * 1000) / 10}`;
  const arm = k => {
    const a = r.arms[k];
    if (!a) return null;
    const w = k === 'three' || k === 'route3' ? (r.weights ? ` [tags ${r.weights[0]}, engine ${r.weights[1]}, sound ${r.weights[2]}]` : '') : '';
    return `  ${ROUTE_NAMES[k]}${w}: top-1 ${pc(a.top1)}, top-3 ${pc(a.top3)}; never-filed ${pc(a.neverFiled?.top1)} / ${pc(a.neverFiled?.top3)}`;
  };
  const c = r.choice ? r.arms[r.choice] : null;
  const verdict = !r.blendOnFile ? 'File doesn’t run the blend, so sound keeps leading'
    : c ? `${ROUTE_NAMES[r.choice]} beats sound leading by ${pts(c.top1 - r.arms.today.top1)} points — File uses it`
    : 'nothing beats sound leading by a point without losing never-filed artists — File unchanged';
  const f = r.family;
  const famArm = f?.arm, famBase = f ? r.arms[f.base] : null;
  return [
    `Sound and the blend on the same ${r.scored} tracks (${r.heard} sound could place):`,
    ...['today', 'blend', 'three', 'route', 'route3'].map(arm).filter(Boolean),
    `Sound and the blend: ${verdict}`,
    f?.confident != null && famArm && famBase
      ? `Family narrowing: family confident on ${pc(f.confident)} of tracks, right ${pc(f.right)}; picks kept in the family top-1 ${pc(famArm.top1)}, top-3 ${pc(famArm.top3)} (without ${pc(famBase.top1)} / ${pc(famBase.top3)}) — ${f.use ? 'File uses it' : 'not used'}`
      : null,
  ].filter(Boolean);
}

/** What the blend's score means for the File screen. */
export function blendVerdict(b) {
  if (b.beatsTags && b.withBridge) return { on: true, short: 'blend beats tags — File uses it',
    text: 'The File screen now takes its picks from the blend. Tracks it has heard still lead with sound, and switching off similar artists below goes back to today’s picks.' };
  if (b.beatsTags) return { on: false, short: 'ahead without similar artists — File unchanged (needs them on)',
    text: 'Ahead, but this run had no similar artists, and the File screen only uses the blend with them. Switch them on and score again.' };
  return { on: false, short: 'blend not a point ahead of tags — File unchanged',
    text: 'Not at least a point ahead of today’s engine on tracks it wasn’t tuned on, so the File screen keeps today’s picks.' };
}

/** The blended line on the score card. Empty without one. */
function blendCard(v, p, esc) {
  const b = v && !v.error ? v.blend : null;
  if (!b) return '';
  const nf = b.neverFiled, verdict = blendVerdict(b), names = ['today’s', 'blended'];
  return `<h3 class="eng-h3">Today’s engine and this one, together</h3>
    <p class="why">Each playlist gets a score from both engines${b.withBridge ? ' (this one with similar artists)' : ''},
      each scaled so its best pick is 100%, then mixed: ${Math.round(b.weight * 100)}% tags. The mix is chosen on four
      folds and scored on the fifth, five times over, so these are tracks it wasn’t tuned on. A track with no tags
      is placed by this engine alone.</p>
    <div class="pairs">
      ${pairBars(esc, 'Right first time', b.tags.top1, b.top1, p, null, names)}
      ${pairBars(esc, 'In the top three', b.tags.top3, b.top3, p, null, names)}
      ${nf?.scored ? pairBars(esc, 'Right first time, artists not in any genre playlist yet', nf.tags.top1, nf.top1, p, null, names) : ''}
    </div>
    <p class="why gateverdict eng-mt12"><span class="tag ${verdict.on ? 'ok' : 'idle'}">${verdict.on ? 'used on File' : 'not used'}</span>
      ${esc(verdict.text)}</p>`;
}

/** BUILD-8 B1: the playlists that hold several distinct sounds, by name, so a split can be considered. */
export function splitsLine(w, nameOf = () => null) {
  const s = w?.centresChoice?.splits ?? w?.arms?.centres?.splits ?? [];
  if (!s.length) return null;
  const shown = s.slice(0, 6).map(x => `${nameOf(x.id) ?? 'a playlist'} (${x.k} sounds, ${x.members} heard)`);
  return `Holds several sounds: ${shown.join('; ')}${s.length > 6 ? `; and ${s.length - 6} more` : ''}. Each could be split into one playlist per sound.`;
}

/** BUILD-8 S2: the small playlists that borrowed a sound, and from where. */
export function borrowedLine(w, nameOf = () => null) {
  const b = w?.priorChoice?.borrowed ?? w?.arms?.prior?.borrowed ?? [];
  if (!b.length) return null;
  const from = f => (f === 'both' ? 'family and name' : f === 'name' ? 'its name' : 'its family');
  const shown = b.slice(0, 6).map(x => `${nameOf(x.id) ?? 'a playlist'} (${x.members} heard, from ${from(x.from)})`);
  return `Small playlists borrowing a sound: ${shown.join('; ')}${b.length > 6 ? `; and ${b.length - 6} more` : ''}.`;
}

/** Sound's part of the pasteable summary. Counts and rates only. */
function audioLines(v, pc, maestScoreText, nameOf = () => null) {
  const w = v.mine?.withAudio;
  if (!w) return [];
  const g = w.gate ?? {};
  return [
    `With sound${w.soundFirst ? ' (sound-first, genre-only artist graph)' : ''}: top-1 ${pc(w.top1)}, top-3 ${pc(w.top3)} (weights audio ${w.weights?.audio}, learned ${w.learner ? w.weights?.learned : 'none'})`,
    `Never-filed artists with sound: top-1 ${pc(w.neverFiled.top1)} (without ${pc(v.mine.neverFiled?.top1)})`,
    `Sound coverage: ${w.heard} of ${v.mine.scored} scored tracks heard (${w.heardNeverFiled} never-filed), `
      + `${w.analysed} analysed in all; had a say on ${w.judged}, changed ${w.changed} top answers`,
    `Audio gate: ${g.pass === true ? 'PASS' : g.pass === false ? 'not yet' : 'undecided'} (${g.reason ?? '—'}) — ${g.text ?? ''}`,
    ...(w.arms?.maest && maestScoreText ? [maestScoreText(w, pc)] : []),
    ...(w.nearChoice?.text ? [w.nearChoice.text] : []),
    ...(w.centresChoice?.text ? [w.centresChoice.text] : []),
    ...(splitsLine(w, nameOf) ? [splitsLine(w, nameOf)] : []),
    ...(w.priorChoice?.text ? [w.priorChoice.text] : []),
    ...(borrowedLine(w, nameOf) ? [borrowedLine(w, nameOf)] : []),
    ...(v.identify?.scored ? [
      `Naming genres by sound (${v.identify.scored} filed tracks): genre ${pc(v.identify.genre)}, sub-genre ${pc(v.identify.specific)}; `
        + `model alone ${pc(v.identify.modelOnly.genre)} / ${pc(v.identify.modelOnly.specific)}; `
        + `tempo fits ${pc(v.identify.tempo)} of ${v.identify.tempoJudged}`,
      ...(v.identify.bpm?.heard ? [`BPM known on ${pc(v.identify.bpm.known)} of ${v.identify.bpm.heard} heard tracks`
        + (Object.keys(v.identify.bpm.why).length ? ` (unknown: ${Object.entries(v.identify.bpm.why).map(([k, n]) => `${n} ${k}`).join(', ')})` : '')
        + (v.identify.bpm.judged ? `; BPM inside its playlist's genre range ${pc(v.identify.bpm.inRangeRaw)} as read, ${pc(v.identify.bpm.inRangeShown)} as shown, ${v.identify.bpm.moved} moved` : '')] : []),
      ...(v.identify.bpm?.deezer?.both ? [`BPM from Deezer: agrees on ${pc(v.identify.bpm.deezer.rate)} of ${v.identify.bpm.deezer.both} tracks that have both`] : []),
      `By genre: ${v.identify.byGenre.map(g => `${g.name} ${g.right}/${g.n}`).join(', ')}`,
    ] : []),
  ];
}

/** 0 nothing filed, 1 sparse, 2 working, 3 established. */
const RUNG_TONE = ['warn', 'warn', 'ok', 'ok'];

const RUN_LABEL = { score: 'Score', listen: 'Listening', deep: 'Deep listen' };
const RUN_WHY = { first: 'first check', listened: 'after listening', heard: 'after more was heard', weekly: 'weekly check', manual: 'run by hand' };

/**
 * Past runs (BUILD-7 M1): every Score run's full report and the end of every
 * listening run, kept on this device (bf_run_history), each with its own Copy,
 * so a report not copied at the time is still there tomorrow. '' with none.
 */
export function pastRunsCard(runs, esc) {
  if (!runs?.length) return '';
  const pc = x => (x == null ? '—' : Math.round(x * 100) + '%');
  const n = x => Number(x || 0).toLocaleString('en-GB');
  const row = r => {
    const sub = r.kind === 'score'
      ? [`top-1 ${pc(r.top1)}`, `top-3 ${pc(r.top3)}`, r.recovered ? 'headline only' : RUN_WHY[r.why] ?? null, r.build ? `build ${r.build}` : null]
      : [`${n(r.done)} of ${n(r.total)} tracks`, r.state === 'done' ? 'finished' : 'stopped', r.heard ? `${n(r.heard)} heard in all` : null];
    return `<div class="row"><div class="main">
      <div class="ttl">${esc(RUN_LABEL[r.kind] ?? r.kind)} · ${esc(r.when ?? '')}</div>
      <div class="sub">${esc(sub.filter(Boolean).join(' · '))}</div>
      ${r.diff?.length ? `<div class="sub">Since the run before: ${esc(r.diff.join('; '))}</div>` : ''}
    </div>${r.text ? `<button class="b sm" type="button" data-act="histCopy" data-kind="${esc(r.kind)}" data-at="${r.at}">Copy</button>` : ''}</div>`;
  };
  const head = runs.slice(0, 4), rest = runs.slice(4);
  return `<div class="card" id="pastRuns">
    <h2 class="eng-h2 eng-h2-tight">Past runs</h2>
    <p class="why">Each Score and listening run is kept on this device, so you can copy one later.</p>
    <div class="rows eng-mt10">${head.map(row).join('')}</div>
    ${rest.length ? `<details class="eng-mt8"><summary class="sub">${rest.length} older</summary>
      <div class="rows">${rest.map(row).join('')}</div></details>` : ''}
  </div>`;
}

export function view(c) {
  const { ENG, LIB, esc, VALIDATE_N, idb, engineTargets, engineInBackground, bridgeOn, bridgeProgressText, maestScoreText } = c;
  const pastCard = pastRunsCard(c.runHistoryView?.() ?? [], esc);
  const head = `<h1>How it picks</h1>
    <p class="lede">What Betterfy has learnt from your own playlists, and how often it gets your filing right. Learning and scoring here change nothing in Spotify.${c.infoBtn?.('engine', 'Engine', `<p>No key, no other website, no genre list written by somebody else: just who you file together, on which label, in what shape
      of record, from when. Everything here is what it <i>would</i> do, until the score below shows it, blended with today's engine,
      beating today's engine on your own filing. Then the File screen's picks come from the blend.</p>`) ?? ''}</p>`;

  // Nothing to file into is a setting, not a result: say where it is fixed.
  if (!engineTargets().length) return `${head}
    <div class="card">
      <h2 class="eng-h2">No genre playlists yet</h2>
      <p>Both engines only file into playlists that take suggestions, and none of yours do yet — none of
        their names say what genre they are. Mark the ones that are genre playlists in Library, then
        come back.</p>
      <div class="rowbtns eng-mt18"><button class="b go" data-act="lists">Open Library</button></div>
    </div>${pastCard}`;

  if (ENG.status === 'idle') return `${head}
    <div class="card">
      <h2 class="eng-h2">Learn my library</h2>
      <p>Reads your ${LIB.playlists.length.toLocaleString()} playlists once and works out what each one means.
        Takes a few seconds, and is remembered afterwards so it is a one-off. It runs on this device —
        nothing is sent anywhere. It starts by itself a few seconds after the app opens; this button is
        only for when it could not.</p>
      <div class="rowbtns eng-mt18">
        <button class="b big go" data-act="go">Learn my library</button>
      </div>
    </div>${pastCard}`;

  if (ENG.status === 'working') return `${head}
    <div class="card">
      <h2 class="eng-h2">Working…</h2>
      <p>Working out what your playlists mean — the arithmetic for every pair of artists you file together.
        ${engineInBackground() ? 'It runs in the background' : 'On a big library this holds the page up for a moment'},
        and it only happens once.</p>
    </div>${pastCard}`;

  if (ENG.status === 'error') return `${head}
    <div class="card">
      <h2 class="eng-h2">That didn't work</h2>
      <p class="why">${esc(ENG.err ?? 'Unknown error')}</p>
      <div class="rowbtns eng-mt16"><button class="b" data-act="go">Try again</button></div>
    </div>${pastCard}`;

  const r = ENG.rung, sh = ENG.shadow;

  const rungCard = `<div class="card">
    <h2 class="eng-h2 eng-rung"><span>How much it has to go on</span>
      <span class="tag ${RUNG_TONE[r.rung] ?? 'warn'} eng-rungtag">${esc(r.name)}</span></h2>
    <p>${esc(r.reason)}.</p>
    <div class="facts eng-mt16">
      <div><span>Playlists it can file into</span><b class="mono">${r.destinations.toLocaleString()}</b></div>
      <div><span>Artists with neighbours</span><b class="mono">${r.artistsConnected.toLocaleString()}</b></div>
      <div><span>Artists in more than one playlist</span><b class="mono">${Math.round((r.connectedShare ?? 0) * 100)}%</b></div>
      ${r.rung <= 1 ? `<hr><p>Filing more of your library into more playlists is what raises this —
        not waiting, and not any setting.</p>` : ''}
    </div>
  </div>`;

  // Agreement is not accuracy, and dressing it as accuracy would be the whole
  // failure this screen exists to avoid: these tracks are unfiled, so there is
  // no right answer to measure against. It says how often the two engines would
  // hand you a different playlist. The score is the next card down.
  const pc = sh.judged ? Math.round((sh.agree / sh.judged) * 100) : null;
  const shadowCard = `<div class="card">
    <h2 class="eng-h2">What it would do differently</h2>
    <p>The next ${sh.rows.length} ${sh.rows.length === 1 ? 'track' : 'tracks'} waiting to be filed, with today's
      suggestion beside this engine's. These are unfiled, so neither column is <i>known</i> to be right —
      this is only where the two disagree.</p>
    ${/* The shape-only count sits outside the `judged` branch deliberately. It used
          to be inside it, so on a backlog where today's engine has no suggestions
          at all — a listener with no tag coverage, which is the case this screen
          exists for — the whole summary vanished and took the one caveat that
          mattered with it. */''}
    ${sh.rows.length ? `<div class="facts eng-mt16">
      ${sh.judged ? `<div><span>Same playlist</span><b class="mono">${pc}% (${sh.agree} of ${sh.judged})</b></div>
      <div><span>Only this engine had an answer</span><b class="mono">${sh.onlyMine}</b></div>
      <div><span>Only today's engine did</span><b class="mono">${sh.onlyTheirs}</b></div>`
      : `<div><span>Nothing to compare against</span><b class="mono">today's engine suggested nothing for any of these</b></div>
      <div><span>This engine had an answer for</span><b class="mono">${sh.onlyMine} of ${sh.rows.length}</b></div>`}
      ${sh.shapeOnly ? `<div><span>Placed on shape alone, with nothing about the artist</span><b class="mono">${sh.shapeOnly}</b></div>` : ''}
      ${sh.decided ? `<hr><div><span>Confident · short list · not sure</span><b class="mono">${
        sh.decided.confident} · ${sh.decided.choose} · ${sh.decided.unsure}</b></div>` : ''}
    </div>` : ''}
    ${sh.rows.length ? `<div class="rows eng-mt18">
      ${engRows(sh.rows, row => {
        // Once calibrated, the checked answer is the answer: "not sure" is no
        // answer, and a short list that includes today's suggestion agrees with it.
        const answer = row.decision ? (row.decision.kind === 'unsure' ? null : row.decision.playlists)
                                    : row.mine ? [row.mine] : null;
        const same = !!(row.theirs && answer?.some(x => x.id === row.theirs.id));
        return `<div class="row"><details class="engrow">
          <summary>
            <div class="main">
              <div class="ttl">${esc(row.title)}
                <span class="tag ${same ? 'ok' : answer ? 'warn' : 'idle'} eng-ml6">${
                  same ? 'agree' : answer && row.theirs ? 'differ' : answer ? 'new answer' : 'no answer'}</span>${
                  row.shapeOnly ? '<span class="tag idle eng-ml4">shape only</span>' : ''}</div>
              <div class="sub">${esc(row.artist)}</div>
            </div>
            <div class="cmp">
              <div><em>today</em>${row.theirs ? `<b>${esc(row.theirs.name)}</b>` : '<i>no suggestion</i>'}</div>
              <div><em>this engine</em>${row.decision ? decisionHtml(row.decision, esc)
                : row.mine ? `<b>${esc(row.mine.name)}</b>` : '<i>won&rsquo;t guess</i>'}</div>
            </div>
          </summary>
          <div class="eng-rowbody">
            ${row.mine ? `<p class="why">${Math.round(row.mine.score * 100)}% fit${
              row.band ? ` · ${esc(String(row.band).toLowerCase())} confidence` : ''}${
              row.declined ? ' · and it declined to commit to it' : ''}</p>` : ''}
            ${row.shapeOnly ? `<p class="whynone">Nothing below is about this record in particular — it has
              never seen you file this artist, and does not know the label. A seven-minute single from the
              2020s fits a playlist of seven-minute singles from the 2020s, which is true and is not much.
              Treat this one as a shrug, whatever the percentage says.</p>` : ''}
            ${/* Each clause is {mark, text}: ✓ carries the placement, · supports it,
                  ! argues against. The mark is the engine's own confidence in
                  that one piece of evidence, so it is shown rather than flattened
                  away. */''}
            ${row.why?.length ? `<ul class="whylist">${row.why.map(w =>
              `<li><span class="wmark">${esc(w.mark ?? '')}</span> ${esc(w.text ?? w)}</li>`).join('')}</ul>`
              : `<p class="whynone">${row.mine
                ? 'Nothing it could say about this would distinguish one of your playlists from another, so it says nothing rather than padding the answer out.'
                : 'It has no evidence for this track that separates your playlists at all — an artist it has never seen you file, on a label it does not know. It would rather say nothing than guess.'}</p>`}
          </div>
        </details></div>`;
      })}
    </div>` : ''}
  </div>`;

  const p = x => x == null ? '—' : Math.round(x * 100) + '%';
  const v = ENG.val;
  const verdict = v && !v.error && v.base
    ? (v.mine.top1 > v.base.top1 ? 'ahead' : v.mine.top1 < v.base.top1 ? 'behind' : 'level') : null;
  const valCard = `<div class="card">
    <h2 class="eng-h2">Is it actually any better?</h2>
    <p>The honest test, and the one that decides whether this engine should ever take over. Your
      already-filed tracks are the answer key: hold one out, rebuild from a library that never saw it,
      and see whether each engine puts it back where you had it. Both are scored on the same
      ${VALIDATE_N.toLocaleString()} tracks, over the same folds.</p>
    <p class="why">It measures agreement with <b>your</b> habits, not musical truth. If your library is
      systematically misfiled it will reproduce that faithfully, and it cannot tell you so.</p>
    ${v?.error ? `<p class="why eng-mt12">That didn't work: ${esc(v.error)}</p>` : ''}
    ${v && !v.error ? `<div class="facts eng-mt16">
      <div><span><b>This engine</b> — right first time</span><b class="mono">${p(v.mine.top1)}</b></div>
      <div><span>…in its top three</span><b class="mono">${p(v.mine.top3)}</b></div>
      ${v.weights?.plain ? `<div><span>…with weights fitted to your filing${v.weights.plain.use ? '' : ' (not used)'}</span><b class="mono">${p(v.weights.plain.fitted.top1)} / ${p(v.weights.plain.fitted.top3)}</b></div>` : ''}
      ${v.base ? `<hr>
      <div><span><b>Today's engine</b> — right first time</span><b class="mono">${p(v.base.top1)}</b></div>
      <div><span>…in its top three</span><b class="mono">${p(v.base.top3)}</b></div>` : ''}
      <hr>
      <div><span>Tracks scored, each engine</span><b class="mono">${v.mine.scored.toLocaleString()}</b></div>
      ${fillRow(v.fill, p)}
      ${teachRow(v.teach, p)}
      ${v.base?.noAnswer ? `<p>Today's engine had no tags at all for ${v.base.noAnswer.toLocaleString()} of them.
        Counted as misses: a filing tool that returns nothing has not filed anything.</p>` : ''}
      ${!v.base ? `<p>No tag data is loaded, so there is nothing to compare against — the figure above
        stands on its own.</p>` : ''}
      <p>Took ${v.ms < 950 ? `${v.ms}ms` : `${(v.ms / 1000).toFixed(1)}s`}.</p>
    </div>
    ${verdict ? `<p class="why eng-mt14"><b>${
      verdict === 'ahead' ? 'Ahead.' : verdict === 'behind' ? 'Behind.' : 'Level.'}</b> ${
      verdict === 'ahead' ? 'On your library, reading nothing but your own filing beats reading the tag table.'
      : verdict === 'behind' ? 'On your library the tag table still wins, so this engine should not take over. That is what the test is for.'
      : 'There is nothing to choose between them on your library.'}</p>` : ''}
    ${weightsCard(v, p, esc)}
    ${bridgeCard(v, p, esc)}
    ${blendCard(v, p, esc)}
    ${audioCard(v, p, esc, maestScoreText)}
    ${v && !v.error ? calibCard(p, ENG.calib) : ''}
    ${weakCard(v, LIB, p, esc)}` : ''}
    <label class="check-row eng-mt14"><input type="checkbox" data-act="bridgeToggle" id="bridgeToggle" ${bridgeOn() ? 'checked' : ''}
      ${ENG.valRunning ? 'disabled' : ''}> Also try similar artists (asks Deezer, ListenBrainz and Wikidata about the artists being scored)</label>
    <div class="rowbtns eng-mt10">
      ${/* Score + Tune run by themselves (a minute in, then weekly: autoscore.js), so the two
            buttons became one small "Run again now" (DESIGN-PLAN §7.7 A4, provisional). */''}
      <button class="b sm" data-act="scoreTune" ${ENG.valRunning || c.TUNE?.running ? 'disabled' : ''}>${
        ENG.valRunning ? 'Scoring…' : c.TUNE?.running ? 'Tuning…' : v ? 'Run again now' : 'Run now'}</button>
      ${v && !v.error && !ENG.valRunning ? `<button class="b sm" data-act="copy">Copy results</button>` : ''}
    </div>
    ${c.autoScoreText ? `<p class="why eng-mt10" id="autoScore">${esc(c.autoScoreText())}</p>` : ''}
    ${ENG.valRunning && ENG.valStage === 'bridge' ? `<p class="why eng-mt12" id="bridgeProgress" aria-live="polite">${esc(bridgeProgressText())}</p>
      <p class="why">The first run asks about each artist being scored — a few hundred, a minute or two. Every answer is
        remembered on this device for two months, so later runs only ask about what's new.</p>` : ''}
    ${ENG.valRunning && ENG.valStage !== 'bridge' ? `<p class="why eng-mt12">Learning your library from scratch ten times over —
      five folds, two engines. ${engineInBackground()
        ? 'It runs in the background, so the app stays usable — just leave this screen open until it finishes.'
        : 'On a big library that can take a while, and the page will freeze in bursts while it happens.'}
      Capping the tracks scored does not make it quicker: the rebuilds are the cost, and there are ten of
      them either way.</p>` : ''}
  </div>`;

  const tuneCard = tuneCardHtml(c, esc);

  const pairCard = ENG.pairs?.length ? `<div class="card">
    <h2 class="eng-h2">Playlists it can't tell apart</h2>
    <p>Usually a fact about the library rather than a fault in the engine: two playlists holding the same
      kind of music, or one that is really a view of another. Worth knowing, because a track landing in
      either would be defensible.</p>
    <div class="rows eng-mt16">
      ${/* bucketPairs only ever returns pairs it could NOT separate, so there is
            no "distinct" case to render here. */ ''}
      ${ENG.pairs.map(pr => `<div class="row"><div class="main">
        <div class="ttl">${esc(pr.a?.name ?? '?')} &nbsp;·&nbsp; ${esc(pr.b?.name ?? '?')}</div>
        <div class="sub">${pr.verdict === 'view'
          ? `one looks like a view of the other — ${Math.round((pr.overlap ?? 0) * 100)}% of the smaller sits in the larger`
          : 'it cannot separate these two by the music in them'}</div>
      </div><span class="tag warn">${esc(pr.verdict)}</span></div>`).join('')}
    </div>
  </div>` : '';

  return `${head}
    <p class="mono eng-learnt">${
      ENG.from === 'cache' ? 'revived from this device' : 'learned'} in ${ENG.ms.toLocaleString()}ms${
      idb.durable ? '' : ' · not remembered, because this browser is not letting the app store anything'}</p>
    ${rungCard}
    ${shadowCard}
    ${valCard}
    ${pastCard}
    ${tuneCard}
    ${pairCard}
    <div class="rowbtns eng-foot">
      <button class="b sm" data-act="reset">Forget and learn again</button>
    </div>`;
}

const TUNE_STAGE = { sound: 'filing by sound', ident: 'naming genres by sound', misfit: 'Tidy by sound' };

/**
 * The Tune card (BUILD-6 T1): per constant, the shipped value, the best of a small
 * grid on this account's own held-out tracks, and the measured change. Only rows
 * that clear the bar can be kept, and only on this device.
 */
export function tuneCardHtml(c, esc) {
  const T = c.TUNE;
  if (!T || (!T.res && !T.running && !T.err && !T.saved)) return '';
  const rows = T.res?.rows ?? [];
  const nPass = rows.filter(r => r.pass).length;
  const kept = Object.entries(T.over ?? {}).flatMap(([g, o]) => Object.entries(o).map(([k, v]) => `${g}.${k} ${v}`));
  const body = T.running
    ? `<p class="why" aria-live="polite">Trying each constant over a small range on your own held-out tracks, one group at a time${
        T.stage ? ` (now: ${esc(TUNE_STAGE[T.stage] ?? T.stage)})` : ''}. It runs ${c.engineInBackground() ? 'in the background' : 'on the page, which may stutter'}.</p>`
    : T.err ? `<p class="why">The sweep could not finish: ${esc(T.err)}</p>`
    : T.res ? `${rows.length ? `<div class="rows">${rows.map(r => `<div class="row"><div class="main">
        <div class="ttl">${esc(r.label)}</div>
        <div class="sub">${r.best === r.current ? `keep ${esc(r.current)}` : `now ${esc(r.current)}, best ${esc(r.best)}: ${esc(r.delta)}`}</div>
      </div><span class="tag ${r.pass ? 'ok' : 'warn'}">${r.pass ? 'clears the bar' : r.best === r.current ? 'keep' : 'not enough'}</span></div>`).join('')}</div>` : ''}
      ${(T.res.skipped ?? []).map(s => `<p class="why">${esc(s.title)}: not swept, ${esc(s.why)}.</p>`).join('')}
      <p class="why">A change only counts if it beats today's value on both halves of your held-out tracks by the bar for its group.
        Nothing here is shared, and nothing changes until you choose to keep it.</p>` : '';
  return `<div class="card" id="tuneCard">
    <h2 class="eng-h2">Tune</h2>
    ${body}
    ${kept.length ? `<p class="why">In use on this device: ${esc(kept.join(', '))}.</p>` : ''}
    <div class="rowbtns eng-mt10">
      ${T.res && nPass && !T.running ? `<button class="b go" data-act="tuneApply">Use the ${nPass} that cleared the bar</button>` : ''}
      ${T.res && !T.running ? `<button class="b" data-act="tuneCopy">Copy tune results</button>` : ''}
      ${T.saved ? `<button class="b sm" data-act="tuneReset">Reset to default</button>` : ''}
    </div>
  </div>`;
}

/** `data-act` -> handler(ctx, el, ev). Click, except the checkbox, which is `change`. */
export const actions = {
  go: c => c.engineAnalyse(),
  validate: c => c.engineValidate(),
  scoreTune: c => c.engineScoreTune(),
  tuneApply: async c => { await c.tuneApply(); c.toast('Kept on this device. Reset to default undoes it.'); c.render(); },
  async tuneReset(c) { await c.tuneForget(); c.toast('Back to the defaults.'); c.render(); },
  /** Copy the sweep as one block, to paste next to the Score card. */
  async tuneCopy(c) {
    const text = c.tuneBlock(c.TUNE?.res);
    if (!text) return;
    try { await c.navigator.clipboard.writeText(text); return c.toast('Copied: paste it with the score.'); }
    catch { /* fall through to share */ }
    try { if (c.navigator.share) { await c.navigator.share({ text }); return; } } catch { return; }
    c.prompt('Copy this:', text);
  },
  lists: c => c.go('lists'),
  bridgeToggle: (c, el) => {
    if (el.checked) c.LS.removeItem('bf_bridge_off'); else c.LS.setItem('bf_bridge_off', '1');
    // File's blend reads the switch on every pick; this lets it re-check from the start.
    c.blendForget();
  },
  /** Copy the score as text; no clipboard permission offers the share sheet, then a manual copy. */
  async copy(c) {
    const text = summary(c, await c.getLog?.().catch(() => null));
    if (!text) return;
    try { await c.navigator.clipboard.writeText(text); return c.toast('Copied — paste it wherever you like.'); }
    catch { /* fall through to share */ }
    try { if (c.navigator.share) { await c.navigator.share({ text }); return; } } catch { return; }
    c.prompt('Copy this:', text);
  },
  /** Copy one past run's report (Past runs). */
  async histCopy(c, el) {
    const r = (c.runHistoryView?.() ?? []).find(x => String(x.at) === el.dataset.at && x.kind === el.dataset.kind);
    const text = r?.text;
    if (!text) return;
    try { await c.navigator.clipboard.writeText(text); return c.toast('Copied — paste it wherever you like.'); }
    catch { /* fall through to share */ }
    try { if (c.navigator.share) { await c.navigator.share({ text }); return; } } catch { return; }
    c.prompt('Copy this:', text);
  },
  /** Forget the learned space, so the next analysis rebuilds from the library. */
  async reset(c) {
    try { await c.idb.del(c.SPACE_KEY); } catch {}
    try { await c.idb.del(c.CAL_KEY); } catch {}
    // And the blend the File screen was using, and the fitted weights: both were fitted on what is being forgotten.
    try { await c.idb.del(c.BLEND_KEY); } catch {}
    c.blendForget();
    await c.weightsForget();
    await c.tuneForget?.();
    Object.assign(c.ENG, { status:'idle', space:null, rung:null, shadow:null,
                           pairs:null, val:null, calib:null, ms:0, from:null });
    c.toast('Cleared. The next analysis rebuilds from your library.');
    c.render();
  },
};
