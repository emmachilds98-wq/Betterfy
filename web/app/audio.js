/* ===========================================================================
 * "Listen to my music" (docs/AUDIO-BUILD-PLAN.md WP-B2)
 *
 * On by default (switching it off is saved and wins), and it costs nothing
 * before listening starts: docs/audio.js (~120 KB) is fetched on first use, the
 * models (~22 MB, self-hosted under models/) and onnxruntime-web's WASM
 * (~15 MB, jsDelivr) only when listening actually starts, and only on Wi-Fi
 * unless told otherwise. Each track is looked up on Deezer by its ISRC, two
 * ~10 s windows of the 30 s preview are downloaded and decoded, heard by the
 * model in a Worker, and reduced to a ~2.5 KB record in IndexedDB. The audio
 * itself is never kept.
 *
 * Nothing here changes a suggestion: the records are what the engine's audio
 * component and the learner read, and WP-E2's gate decides when that counts.
 * ======================================================================== */
const ORT_BASE = '__ORT_BASE__', ORT_FALLBACK = '__ORT_FALLBACK__', AUDIO_MODELS = '__AUDIO_MODELS__';
const AUDIO_MODEL_FILE = 'discogs-effnet-bsdynamic-1.onnx';
// The heads this build hosts. approachability/engagement are not shipped.
const AUDIO_HEAD_FILES = { mtg_jamendo_moodtheme: 'mtg_jamendo_moodtheme-discogs-effnet-1.onnx',
  voice_instrumental: 'voice_instrumental-discogs-effnet-1.onnx', danceability: 'danceability-discogs-effnet-1.onnx' };

const AUDIO = { ctrl: null, store: null, vm: null, records: null, labels: null, wifiOk: false, err: null, worker: null, wear: null,
                maest: null, maestVm: null };

let AUDIO_JS = null;
function audioLoad() {
  return AUDIO_JS ??= new Promise((ok, bad) => {
    if (globalThis.BetterfyAudio) return ok(true);
    const s = document.createElement('script');
    s.src = 'audio.js?v=__BUILD__';
    s.onload = () => globalThis.BetterfyAudio ? ok(true) : bad(new Error('audio.js loaded but defined nothing'));
    s.onerror = () => bad(new Error('could not fetch audio.js'));
    document.head.appendChild(s);
  }).catch(e => { AUDIO_JS = null; throw e; });
}

/** The saved settings; readable before audio.js has loaded, with the same defaults. */
function audioSettings() {
  const computer = audioOnComputer();
  if (globalThis.BetterfyAudio) return BetterfyAudio.readAudioSettings(LS, { computer });
  let s = null; try { s = JSON.parse(LS.getItem('bf_audio') || 'null'); } catch { s = null; }
  // A saved off counts only when it was chosen (web/audio/settings.mjs offChosen); a saved
  // narrow scope only when it was picked (scopeChosen), else a computer hears everything.
  const narrow = s?.scope === 'playing+unfiled' && s?.scopeChosen === true;
  return { on: !(s?.on === false && s?.offChosen === true), wifiOnly: s?.wifiOnly !== false,
           scope: s?.scope === 'all' || (computer && !narrow) ? 'all' : 'playing+unfiled' };
}
/** A computer: a fine pointer and no touch screen (the test Listening uses for Wi-Fi, too). */
function audioOnComputer() {
  try { return matchMedia('(pointer: fine)').matches && !(navigator.maxTouchPoints > 0); } catch { return false; }
}
/** Save a Listening settings change, the same way whether or not audio.js has loaded. */
function audioSettingsWrite(change) {
  if (globalThis.BetterfyAudio) return BetterfyAudio.writeAudioSettings(LS, change, { computer: audioOnComputer() });
  let s = null; try { s = JSON.parse(LS.getItem('bf_audio') || 'null'); } catch { s = null; }
  const next = { ...audioSettings(), ...change };
  if ('scope' in change || s?.scopeChosen === true) next.scopeChosen = true; else delete next.scope;
  if (next.on === false) next.offChosen = true;
  LS.setItem('bf_audio', JSON.stringify(next));
}

const audioModelUrl = f => new URL(AUDIO_MODELS + f, location.href).href;

/** "Deep listen (laptop)" settings (web/audio/deep-settings.mjs), readable before audio.js has loaded. */
function deepSettings() {
  if (globalThis.BetterfyAudio?.readDeepSettings) return BetterfyAudio.readDeepSettings(LS);
  let s = null; try { s = JSON.parse(LS.getItem('bf_audio_deep') || 'null'); } catch { s = null; }
  return { maest: s?.maest !== false, clap: s?.clap !== false, beats: s?.beats !== false, memoryOverride: s?.memoryOverride === true };
}
/** May this deep ear run now? 'off' until audio.js has loaded. */
function deepAllowed(ear) {
  if (!globalThis.BetterfyAudio?.deepListenAllowed) return 'off';
  return BetterfyAudio.deepListenAllowed(ear, { settings: deepSettings(), connection: navigator.connection,
    deviceMemory: navigator.deviceMemory, confirmed: AUDIO.wifiOk });
}

/** The models, loaded once into one Worker and shared by everything that
 *  listens (the library queue, and Discover's picks). Null again on failure,
 *  so a retry actually retries. */
let AUDIO_EARS = null;
function audioEars() {
  return AUDIO_EARS ??= (async () => {
    const A = BetterfyAudio;
    AUDIO.worker = new Worker('audio-worker.js?v=__BUILD__', { type: 'module' });
    const w = A.createWorkerEar(AUDIO.worker, { modelUrl: audioModelUrl(AUDIO_MODEL_FILE), ortBase: ORT_BASE,
      headUrls: Object.fromEntries(Object.entries(AUDIO_HEAD_FILES).map(([k, f]) => [k, audioModelUrl(f)])) });
    AUDIO.wear = w; // CLAP (WP-C2) loads into this same Worker
    const r = await w.ready;
    return { ear: w.ear, heads: r?.heads?.length ? w.heads : undefined, summariseHeads: A.summariseHeads };
  })().catch(e => { AUDIO_EARS = null; throw e; });
}

/** Load the bundle, open the store, build the controller. Once. */
async function audioInit() {
  if (AUDIO.ctrl) return AUDIO.ctrl;
  await audioLoad();
  const A = BetterfyAudio;
  AUDIO.store = A.openAudioStore();
  AUDIO.ctrl = A.createAudioController({
    store: AUDIO.store,
    lookup: (isrc, o) => A.lookup(isrc, { jsonp: deezerJsonp, ...o }),
    fetchPreview: url => A.fetchPreview(url, { fetch: (u, init) => fetch(u, init) }),
    decode: buf => A.decodeTo16k(buf),
    loadEar: audioEars,
    // L1: the last few per-stage timings, kept on this device (numbers only).
    timingSeed: audioTimingRead(),
    onTiming: snap => audioTimingWrite(snap),
    // CLAP (WP-C2): only while "Search by description" is ticked and Wi-Fi allows it.
    // Its encoder (~77 MB) loads in the same Worker on the first such run.
    clapOn: () => deepAllowed('clap') === 'ok',
    loadClap: async () => {
      await audioEars();
      const c = await AUDIO.wear.loadClap(audioModelUrl(A.CLAP_MODEL_FILE));
      return { decode: buf => A.decodeTo48k(buf), embed: c.embed };
    },
    // Beat This (tempo): opt-in, Wi-Fi only, only for tracks whose half/double time the DSP is unsure of.
    // Its model (~10 MB) loads in the same Worker on the first such run.
    beatsOn: () => deepAllowed('beats') === 'ok',
    loadBeats: async () => {
      await audioEars();
      return AUDIO.wear.loadBeats(audioModelUrl(A.BEAT_MODEL_FILE));
    },
    // Key v4 (keynet.mjs): on wherever listening runs, no switch (owner rule: on by default).
    // Its model (~1 MB) loads in the same Worker on the first run.
    loadKeyNet: async () => {
      await audioEars();
      return AUDIO.wear.loadKeyNet(audioModelUrl(A.KEYNET_MODEL_FILE));
    },
    onChange: vm => { AUDIO.vm = vm; audioRedraw(); audioMidRun(vm); if (typeof runHistoryWatch === 'function') runHistoryWatch('listen', vm); },
  });
  await audioRefresh();
  // The style names, for ProfileVM. Optional: a playlist row without them still says how much was heard.
  fetch(audioModelUrl('discogs-effnet-bsdynamic-1.json')).then(r => r.ok ? r.json() : null)
    .then(j => { AUDIO.labels = j?.classes ?? null; }).catch(() => {});
  return AUDIO.ctrl;
}

/* While listening runs, re-read the heard records every so often (not only at
 * the start and end of a run), so the File card can name and file newly heard
 * tracks, and Tidy can judge them, without waiting for the run to finish.
 * refresh() itself emits a change, hence the flag. */
const AUDIO_MIDRUN = { every: 25, minMs: 30000 };
let AUDIO_MIDRUN_AT = { heard: 0, t: 0, busy: false };
function audioMidRun(vm) {
  if (vm?.state !== 'running' || AUDIO_MIDRUN_AT.busy) return;
  const now = Date.now();
  if ((vm.heard ?? 0) - AUDIO_MIDRUN_AT.heard < AUDIO_MIDRUN.every || now - AUDIO_MIDRUN_AT.t < AUDIO_MIDRUN.minMs) return;
  AUDIO_MIDRUN_AT = { heard: vm.heard ?? 0, t: now, busy: true };
  fire((async () => {
    try { await audioRefresh(); } finally { AUDIO_MIDRUN_AT.busy = false; }
    // The File card picks new tracks up through soundHear; a rebuild is due only once enough more was heard.
    if (view === 'inbox') soundWarm();
    store.touch('audio');
  })());
}

async function audioRefresh() {
  if (!AUDIO.ctrl) return;
  AUDIO.records = await AUDIO.ctrl.refresh();
  LABELCHECKS ??= (await idb.get(BetterfyAudio.CHECKS_KEY)) ?? {};
}

/* ---------- mood, voice and energy: shown once checked ----------
 * web/audio/labels-view.mjs. The heads and D4's energy are in every record but
 * hidden; the "Check sound labels" card on Sources asks the listener to mark
 * 30 of them right or wrong, and a label type shows only once 70% of at least
 * 20 are right. Verdicts are this account's only (keyed by Spotify user id).
 * With no records nothing here draws anything. */
let LABELCHECKS = null;
const LABELS = { seed: 1, sample: null };
const labelUser = () => LIB?.user?.id ?? null;
const labelChecks = () => globalThis.BetterfyAudio && LABELCHECKS ? BetterfyAudio.checksFor(LABELCHECKS, labelUser()) : {};
const labelsShownNow = () => globalThis.BetterfyAudio?.labelsShown ? BetterfyAudio.labelsShown(labelChecks(), LS) : null;
function labelCheckHTML() {
  if (!AUDIO.records?.size || !globalThis.BetterfyAudio?.reviewHTML || !labelUser()) return '';
  const A = BetterfyAudio, checks = labelChecks();
  LABELS.sample ??= A.reviewSample(LIB, AUDIO.records, { seed: LABELS.seed, checks, skip: p => isMirrorPlaylist(p) });
  const html = A.reviewHTML(A.reviewVM(LABELS.sample, AUDIO.records, checks));
  return html ? `<section class="srccard srclabels" id="src-labels" aria-labelledby="src-labels-h">${html}</section>` : '';
}
const labelCheckRedraw = () => { const el = document.getElementById('src-labels'); if (el) el.outerHTML = labelCheckHTML(); };
async function labelVerdict(btn) {
  const A = BetterfyAudio, id = btn.dataset.lchk, type = btn.dataset.lt, ok = btn.dataset.lok === '1', me = labelUser();
  const reading = A.readingsOf(AUDIO.records?.get(id))[type];
  const again = A.checksFor(LABELCHECKS, me)[id]?.[type] === ok;   // tapping the chosen answer again clears it
  LABELCHECKS = A.withVerdict(LABELCHECKS, me, id, type, again ? null : ok, reading == null ? null : A.seenOf(type, reading), Date.now(), 'sources');
  await idb.set(A.CHECKS_KEY, LABELCHECKS);
  labelCheckRedraw();
}

/* ---------- the same check, asked on File (BUILD-7 U3) ----------
 * At most once a session (sessionStorage, so a reload in the same tab does not
 * ask again), File asks one question about the track that is playing or was
 * just filed. It sits under the card, never in it, so it cannot stand in for
 * a card's File button. The answer is stored with withVerdict() like a Sources
 * answer, so one track's answer counts once wherever it was given. Nothing
 * shows until records exist, and nothing once every label type has decided. */
const LABEL_ASK = { cur: null };
const labelAskSpent = () => { try { return sessionStorage.getItem(BetterfyAudio.ASK_SESSION_KEY) === '1'; } catch { return !!LABEL_ASK.spent; } };
const labelAskSpend = () => { LABEL_ASK.spent = true; try { sessionStorage.setItem(BetterfyAudio.ASK_SESSION_KEY, '1'); } catch { /* the flag above holds it */ } };
/** File's slot: `cands` are the playing and the just-filed track ({ id, title }), best first. */
function labelAskHTML(cands = []) {
  const ids = cands.map(c => c?.id).filter(Boolean);
  const A = globalThis.BetterfyAudio;
  if (!A?.askFor || !AUDIO.records?.size || !labelUser() || !LABELCHECKS) return '';
  const cur = LABEL_ASK.cur;
  // Shown until it is answered and the card moves on, or its track is no longer the one in view.
  if (cur && !ids.includes(cur.id)) { LABEL_ASK.cur = null; return ''; }
  if (!cur) {
    if (labelAskSpent()) return '';
    const ask = A.askFor(ids, AUDIO.records, labelChecks());
    if (!ask) return '';
    LABEL_ASK.cur = { ...ask, title: cands.find(c => c?.id === ask.id)?.title ?? '' };
    labelAskSpend();
  }
  return A.askHTML(LABEL_ASK.cur, { title: LABEL_ASK.cur.title, checks: labelChecks() });
}
/** Yes / No / Not sure on File's question. File repaints after it (inbox.mjs actions.lblask). */
function labelAskAct(btn) {
  const A = BetterfyAudio, cur = LABEL_ASK.cur, me = labelUser();
  if (!cur || cur.answered != null || !me) return;
  const v = btn?.dataset?.lok;
  if (v === 'pass') { cur.answered = 'pass'; return; }
  const ok = v === '1';
  LABELCHECKS = A.withVerdict(LABELCHECKS, me, cur.id, cur.type, ok, cur.seen, Date.now(), 'file');
  cur.answered = ok;
  LABELS.sample = null;   // Sources draws a fresh sample, with this one counted
  fire(idb.set(A.CHECKS_KEY, LABELCHECKS));
}

/** The heard tracks for the engine (WP-E2 reads them as `audio`), as an array of
 *  records, or null. Null costs nothing: a listener who never switched listening
 *  on never fetches audio.js for the Engine screen's sake. */
async function engineAudio() {
  if (!audioSettings().on && !AUDIO.records) return null;
  try { await audioInit(); await audioRefresh(); } catch { return null; }
  const recs = [...(AUDIO.records?.values() ?? [])].filter(r => !r.miss);
  return recs.length ? recs : null;
}
/** The records as the engine takes them, plus what you told it (WP-L2): a
 *  rejection teaches the sound learner "not there", and the Score run drops the
 *  verdicts on whichever tracks it is holding out. The learner is always the
 *  prototype one (BUILD-5-PLAN §2.3, option b): each playlist's sound is the
 *  average of your own heard tracks in it, and nothing is fitted to playlist
 *  membership — the logistic model stays for offline measurement only. The
 *  worker holds itself to the same (build-web.mjs). */
const ENGINE_LEARN_MODEL = 'prototype';
const engineAudioBase = audio => (audio ? { records: audio, model: ENGINE_LEARN_MODEL, ...(Object.keys(FB).length ? { feedback: FB } : {}) } : audio);
/** artist id → track ids over the whole library, rebuilt when the library object changes. */
let ARTIST_TRACKS = { lib: null, map: null };
const engineTracksByArtist = () => {
  if (ARTIST_TRACKS.lib !== LIB) ARTIST_TRACKS = { lib: LIB, map: globalThis.BetterfyIntrinsic?.tracksByArtist?.(LIB) ?? new Map() };
  return ARTIST_TRACKS.map;
};
/** WP-C1: the second ear places only once a Score run chose it (engineEar). */
const engineAudioIn = audio => {
  const base = engineAudioBase(audio);
  const ear = audio ? engineEar(audio) : 'effnet';
  // Nearest tracks (ENGINE-REVIEW layer 1): only once a Score run chose them.
  // An artist's pooled sound (BUILD-8 N1): likewise, with every artist's tracks from the library.
  if (ear === 'effnet' && audio && globalThis.BetterfyAudio?.artistInUse?.(ENG.calib?.soundChoice ?? null, ear))
    return { ...base, artistPool: { ...BetterfyAudio.ARTIST_POOL_SETTING, byArtist: engineTracksByArtist() } };
  // Several sounds per big mixed playlist (BUILD-8 B1): likewise, only once a Score run chose it.
  if (ear === 'effnet' && audio && globalThis.BetterfyAudio?.centresInUse?.(ENG.calib?.soundChoice ?? null, ear))
    return { ...base, centres: BetterfyAudio.CENTRES_SETTING };
  if (ear === 'effnet' && audio && globalThis.BetterfyAudio?.nearInUse?.(ENG.calib?.soundChoice ?? null, ear))
    return { ...base, near: BetterfyAudio.NEAR_SETTING };
  return ear === 'effnet' ? base : { ...base, ear };
};
/** Which ear places tracks: the first, unless a Score run chose a second ear. */
const engineEar = audio => (globalThis.BetterfyAudio?.chosenEar ? BetterfyAudio.chosenEar(ENG.calib?.soundChoice ?? null, audio) : 'effnet');
/** For the Score run: as the engine takes them, first ear always, plus the second-ear arms when some records have one. */
const engineAudioScore = audio => {
  const base = engineAudioBase(audio);
  const arms = audio && globalThis.BetterfyAudio?.scoreArms ? BetterfyAudio.scoreArms(audio) : null;
  return arms ? { ...base, arms } : base;
};
/** Audio changes a suggestion only once WP-E2's gate has passed on this library. */
const engineAudioGate = () => (ENG.calib?.audioGate ?? ENG.val?.mine?.withAudio?.gate ?? null);

