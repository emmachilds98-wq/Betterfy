import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as ENGINE_SCREEN from '../web/screens/engine.mjs';
import { enrichOrder, listenedWeights } from '../core/personal/relevance.mjs';

/*
 * The Engine screen, run rather than reasoned about.
 *
 * Phase 5's gate in docs/THINKING-ENGINE-PLAN.md is "the queue renders on the
 * phone build", and a passing unit test for `placements()` is not that. The
 * screen is 200 lines of string-building over an engine loaded from a second
 * file, and every way it can break — a renamed export, a field that is called
 * `overlap` and not `share`, a global the lazy loader never defines — breaks it
 * silently, at runtime, on somebody's phone.
 *
 * So these run the real screen code out of the real built page, against the real
 * engine bundle, and read the HTML that comes out. The stubs below are only the
 * app shell: the library, the v1 report the screen compares itself against, and
 * the handful of helpers the page defines elsewhere.
 */

const PAGE = readFileSync(new URL('../docs/index.html', import.meta.url), 'utf8');
const ENGINE = readFileSync(new URL('../docs/engine.js', import.meta.url), 'utf8');

function slice(from, to, what) {
  const i = PAGE.indexOf(from), j = PAGE.indexOf(to);
  assert.ok(i > 0 && j > i, `${what} not found — rebuild with npm run build:web`);
  return PAGE.slice(i, j);
}

const SCREEN = () => slice('/* ======================= the account-native engine',
  "document.addEventListener('click', guard(async e => {", 'the Engine screen');

/** What the Engine screen module is given: the page's own ctx factory (web/app/screens.js). */
const ctxOf = s => vm.runInContext("screenCtx('engine')", s);
const vEngine = s => ENGINE_SCREEN.view(ctxOf(s));

const track = (id, artist, over = {}) => ({
  id, name: 'Track ' + id, artists: [{ id: 'ar-' + artist, name: artist }],
  album: 'Album ' + id, albumType: 'single', albumTracks: 2, trackNo: 1,
  duration_ms: 400000, released: '2021-05-01', popularity: 40,
  isrc: 'GBXYZ21' + String(10000 + Number(String(id).replace(/\D/g, '') || 0)).slice(0, 5),
  added_at: '2024-03-01T00:00:00Z', ...over });

/**
 * Two clearly different families, each with enough crossover for the artist
 * graph to find something, plus two liked tracks nobody has filed.
 */
function library() {
  const house = [], ambient = [];
  for (let i = 0; i < 9; i++) house.push(track('h' + i, 'House' + (i % 3)));
  for (let i = 0; i < 9; i++) ambient.push(track('m' + i, 'Amb' + (i % 3),
    { albumType: 'album', albumTracks: 11, duration_ms: 190000, released: '1996-02-01', popularity: 8 }));
  // Crossover, so some artists appear in more than one bucket.
  const crossA = track('x0', 'House0', { id: 'x0' });
  const crossB = track('x1', 'Amb0', { id: 'x1', albumType: 'album', albumTracks: 11 });
  return {
    playlists: [
      { id: 'p-house', name: 'Tech House', tracks: [...house, crossB] },
      { id: 'p-amb', name: 'Ambient', tracks: [...ambient, crossA] },
      { id: 'p-late', name: 'Late Night', tracks: [...house.slice(0, 6), ...ambient.slice(0, 2)] },
    ],
    liked: [track('u0', 'House1'), track('u1', 'Nobody')],
  };
}

/** The app shell the screen reads, and nothing it does not. */
function screen({ lib = library(), backlog = null, tags = {}, durable = true,
                  worker = null, isMirror = () => false, cfg = null, bridge = false } = {}) {
  const store = new Map();
  // Similar artists are off unless a test asks for them: everything else here
  // must run without reaching for a network that is not there. Listening is on
  // by default in the page; here it is off, since there is no audio.js to load.
  const ls = new Map([['bf_audio', JSON.stringify({ on: false, offChosen: true })], ...(bridge ? [] : [['bf_bridge_off', '1']])]);
  const sandbox = {
    LS: { getItem: k => ls.get(k) ?? null, setItem: (k, v) => ls.set(k, String(v)), removeItem: k => ls.delete(k) },
    ...(worker ? { Worker: worker } : {}),
    console, performance, setTimeout, clearTimeout,
    requestAnimationFrame: fn => setTimeout(fn, 0),
    LIB: lib,
    TAGS: tags,
    // Which playlists take suggestions: every playlist in the fixture, unless a
    // test says otherwise. Both engines file only into these.
    CFG: cfg ?? Object.fromEntries(lib.playlists.map(p => [p.id, { name: p.name, target: !isMirror(p) }])),
    // What the File screen is currently offering, which is the thing the shadow
    // comparison is a comparison *against*.
    R: { backlog: backlog ?? [
      { id: 'u0', title: 'Track u0', artist: 'House1', suggest: [{ id: 'p-house', name: 'Tech House', score: 0.6 }] },
      { id: 'u1', title: 'Track u1', artist: 'Nobody', suggest: [] },
    ] },
    esc: s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])),
    guard: fn => fn,
    isMirrorPlaylist: isMirror,
    renders: 0,
    go: () => {},
    toasts: [],
    idb: {
      get durable() { return durable; },
      get: k => store.get(k) ?? null,
      set: (k, v) => { if (durable) store.set(k, v); },
      del: k => { store.delete(k); },
    },
    document: { head: { appendChild() {} }, createElement: () => ({}) },
  };
  sandbox.render = () => { sandbox.renders++; };
  sandbox.store = { get() {}, on() {}, set() { sandbox.render(); }, touch() { sandbox.render(); } };
  sandbox.toast = m => sandbox.toasts.push(m);
  vm.createContext(sandbox);
  // The engine bundle first, so the screen's lazy loader finds it already present
  // and never needs the DOM. Loaded exactly as a <script> would: bare, global.
  vm.runInContext(ENGINE, sandbox);
  vm.runInContext(SCREEN(), sandbox);
  // The page's D9 ordering, which engineBridge runs its artists through (no listening here: order unchanged).
  Object.assign(sandbox, { enrichOrder, listenedWeights });
  vm.runInContext(slice('/* Listening-weighted enrichment', '/** Fill tag gaps', 'app/sync-tags.js'), sandbox);
  return sandbox;
}

test('the engine bundle defines every global the screen reaches for', () => {
  const s = screen();
  // Named individually on purpose: a renamed export in build-web.mjs's namespace
  // map would otherwise surface as a blank screen with a console error nobody
  // sees, and these are the exact names the screen uses.
  for (const g of ['BetterfyIntrinsic', 'BetterfyColdStart', 'BetterfyExplain',
                   'BetterfyReports', 'BetterfyPersist', 'BetterfyValidate', 'BetterfyBaseline']) {
    assert.equal(vm.runInContext(`typeof ${g}`, s), 'object', `${g} is missing from engine.js`);
  }
  assert.equal(vm.runInContext('typeof BetterfyIntrinsic.buildSpace', s), 'function');
  assert.equal(vm.runInContext('typeof BetterfyBaseline.baselineAccuracy', s), 'function');
});

test('before anything is analysed the screen offers to do it, and claims nothing', async () => {
  const s = screen();
  const html = vEngine(s);
  assert.match(html, /Learn my library/);
  assert.match(html, /data-act="go"/);
  // The promise that makes this screen safe to ship has to be on it (in plain words since Wave F).
  assert.match(html, /change nothing in Spotify/i);
  assert.ok(!/%/.test(html.replace(/[^%]/g, '')) || !/right first time/.test(html),
    'no score before anything was scored');
});

test('analysing renders the rung, the comparison, and an explanation per track', async () => {
  const s = screen();
  await vm.runInContext('engineAnalyse()', s);
  assert.equal(vm.runInContext('ENG.status', s), 'ready', vm.runInContext('ENG.err ?? ""', s));
  const html = vEngine(s);

  assert.match(html, /How much it has to go on/);
  assert.match(html, /Playlists it can file into/);
  assert.match(html, /What it would do differently/);
  // Both tracks in the stub backlog must appear, including the one neither
  // engine has an answer for.
  assert.match(html, /Track u0/);
  assert.match(html, /Track u1/);
  // The two-column comparison, with today's answer and this engine's.
  assert.match(html, /<em>today<\/em>/);
  assert.match(html, /<em>this engine<\/em>/);
  // And the verdict chip must be one of the three real tones, never undefined.
  assert.ok(!/class="tag undefined"/.test(html));
  assert.ok(!/undefined/.test(html), 'nothing on screen should read "undefined"');
  assert.ok(!/\[object Object\]/.test(html), 'and nothing should read "[object Object]"');
});

test('a placement resting on shape alone is marked as one, whatever its percentage', async () => {
  // 'Nobody' appears in no playlist, so the graph has nothing on them — but the
  // track still places, on duration and release type and era, and scored LIKELY
  // the first time this ran. That is honest arithmetic and a misleading thing to
  // show unqualified: generic shape fits a generic bucket comfortably. So the row
  // has to say the evidence is not about this record.
  const s = screen({ backlog: [{ id: 'u1', title: 'Track u1', artist: 'Nobody', suggest: [] }] });
  await vm.runInContext('engineAnalyse()', s);
  const row = JSON.parse(vm.runInContext('JSON.stringify(ENG.shadow.rows[0])', s));
  assert.equal(row.shapeOnly, true, 'no clause should name anything about this artist');
  assert.ok(row.why.length, 'and it should still say what it did go on');

  const html = vEngine(s);
  assert.match(html, /shape only/);
  assert.match(html, /Treat this one as a shrug/);
  assert.match(html, /Placed on shape alone/, 'and the summary should count them');
});

test('a placement backed by the artist graph is not marked shape-only', async () => {
  // House1 is filed in two of the three buckets, so there is real evidence here
  // and the caveat above must not fire — a warning on every row is no warning.
  const s = screen({ backlog: [{ id: 'u0', title: 'Track u0', artist: 'House1',
                                 suggest: [{ id: 'p-house', name: 'Tech House', score: 0.6 }] }] });
  await vm.runInContext('engineAnalyse()', s);
  const row = JSON.parse(vm.runInContext('JSON.stringify(ENG.shadow.rows[0])', s));
  assert.equal(row.shapeOnly, false, 'an artist the account files should produce named evidence');
  assert.ok(row.why.some(w => w.mark === '\u2713'), 'with at least one strong clause');
  assert.ok(!/Treat this one as a shrug/.test(vEngine(s)));
});

test('the shadow comparison never calls agreement accuracy', async () => {
  const s = screen();
  await vm.runInContext('engineAnalyse()', s);
  const html = vEngine(s);
  // These tracks are unfiled: there is no ground truth, so claiming accuracy
  // here would be the exact dishonesty the whole screen is built to avoid.
  const shadow = html.slice(html.indexOf('What it would do differently'),
                            html.indexOf('Is it actually any better?'));
  assert.ok(shadow.length > 100, 'both sections should be present');
  assert.ok(!/\baccurac/i.test(shadow), 'the disagreement section must not claim accuracy');
  assert.match(shadow, /neither column is <i>known<\/i> to be right/);
});

test('the space is cached, so a second analysis revives instead of rebuilding', async () => {
  const s = screen();
  await vm.runInContext('engineAnalyse()', s);
  assert.equal(vm.runInContext('ENG.from', s), 'built');
  // A fresh screen over the same store would be a different sandbox, so reset
  // the in-memory state and re-analyse against the cache this run just wrote.
  vm.runInContext('ENG.status = "idle"; ENG.space = null;', s);
  await vm.runInContext('engineAnalyse()', s);
  assert.equal(vm.runInContext('ENG.from', s), 'cache', 'the second run must use the cache');
  assert.equal(vm.runInContext('ENG.status', s), 'ready');
});

test('a browser that stores nothing still works, and says the result is not remembered', async () => {
  const s = screen({ durable: false });
  await vm.runInContext('engineAnalyse()', s);
  assert.equal(vm.runInContext('ENG.status', s), 'ready');
  assert.equal(vm.runInContext('ENG.from', s), 'built');
  assert.match(vEngine(s), /not remembered/);
});

test('scoring both engines reports the same denominator for each', async () => {
  const s = screen({ tags: { 'ar-House0': { tags: [['tech house', 100]] },
                             'ar-House1': { tags: [['tech house', 90]] },
                             'ar-House2': { tags: [['house', 80]] },
                             'ar-Amb0': { tags: [['ambient', 100]] },
                             'ar-Amb1': { tags: [['ambient', 95]] },
                             'ar-Amb2': { tags: [['drone', 70]] } } });
  await vm.runInContext('engineAnalyse()', s);
  await vm.runInContext('engineValidate()', s);
  const v = vm.runInContext('JSON.stringify(ENG.val ?? null)', s);
  const val = JSON.parse(v);
  assert.ok(val && !val.error, `validation failed: ${val?.error}`);
  assert.ok(val.base, 'with tags present the tag engine must be scored too');
  assert.equal(val.mine.scored, val.base.scored,
    'a comparison is only a comparison if both engines scored the same tracks');

  const html = vEngine(s);
  assert.match(html, /right first time/);
  // One of the three verdicts, and never a claim of musical truth.
  assert.match(html, /Ahead\.|Behind\.|Level\./);
  assert.match(html, /not musical truth/);
});

test('with no tags at all the tag engine is not scored, rather than scored as zero', async () => {
  const s = screen({ tags: {} });
  await vm.runInContext('engineAnalyse()', s);
  await vm.runInContext('engineValidate()', s);
  const val = JSON.parse(vm.runInContext('JSON.stringify(ENG.val)', s));
  assert.equal(val.base, null, 'handing it an empty table and declaring it beaten would be rigging');
  const html = vEngine(s);
  assert.match(html, /nothing to compare against/i);
  assert.ok(!/Ahead\.|Behind\.|Level\./.test(html), 'and no verdict should be announced');
});

test('forgetting clears the cache and returns the screen to its opening state', async () => {
  const s = screen();
  await vm.runInContext('engineAnalyse()', s);
  await ENGINE_SCREEN.actions.reset(ctxOf(s));
  assert.equal(vm.runInContext('ENG.status', s), 'idle');
  assert.equal(vm.runInContext('ENG.space', s), null);
  assert.match(vEngine(s), /Learn my library/);
  // And the next analysis genuinely rebuilds rather than reviving what it just
  // promised to forget.
  await vm.runInContext('engineAnalyse()', s);
  assert.equal(vm.runInContext('ENG.from', s), 'built');
});

test('an engine that cannot be fetched leaves a retry, not a dead screen', async () => {
  const s = screen();
  // Simulate the lazy load failing the way a bad deploy or an offline phone does.
  vm.runInContext('ENGINE_JS = Promise.reject(new Error("could not fetch engine.js"));', s);
  await vm.runInContext('engineAnalyse()', s);
  assert.equal(vm.runInContext('ENG.status', s), 'error');
  const html = vEngine(s);
  assert.match(html, /didn't work/);
  assert.match(html, /data-act="go"/, 'and the retry must still be reachable');
});

test('the Engine is reachable: a section of Settings, and old links land there', () => {
  // A screen nothing routes to is a screen nobody can open, and that failure is
  // invisible to every test that calls the screen's view directly.
  assert.match(PAGE, /\{ id: 'engine', title: 'Your score & how it picks', mod: 'engine'(, advanced: true)? \}/, 'it is a section of the Settings sheet (owner, 2026-11-18)');
  assert.match(PAGE, /engine:\s+\{ section: 'engine' \}/, 'so #/engine and go(\'engine\') open that section');
  assert.ok(!/const VORDER = \[[^\]]*'engine'/.test(PAGE), 'and it is no longer a screen under Library');
  assert.ok(!/data-v="engine"/.test(PAGE), 'it is not on the tab bar');
  assert.match(PAGE, /data-go="engine"/, 'Library links to it');
});


/* ---------- the worker ----------
 *
 * Learning and scoring run in docs/engine-worker.js when the browser has workers,
 * because on a big library they froze the page for seconds (6.2s measured for
 * scoring a 250-playlist library on the live build). These run the real generated
 * worker in its own sandbox, joined to the page's by structuredClone'd messages
 * the way a browser joins them, and hold it to one rule: the worker path must
 * give exactly the answer the main-thread path gives.
 */

const WORKER_SRC = readFileSync(new URL('../docs/engine-worker.js', import.meta.url), 'utf8');

/** A Worker built from the real worker file. `log` records every op it ran. */
function fakeWorker({ log = [], failToStart = false } = {}) {
  return class {
    constructor(url) {
      if (failToStart) throw new Error('workers are blocked here');
      this.url = url;
      const self = {};
      const ctx = { self, performance, Set, Map, Object, Math, JSON, Date, Error, String, Number, Array,
        importScripts: () => vm.runInContext(ENGINE, ctx) };
      self.postMessage = msg => setTimeout(() => this.onmessage?.({ data: structuredClone(msg) }), 0);
      vm.createContext(ctx);
      vm.runInContext(WORKER_SRC, ctx);
      this.self = self;
    }
    postMessage(msg) {
      log.push(msg.op);
      const data = structuredClone(msg);
      setTimeout(() => this.self.onmessage({ data }), 0);
    }
    terminate() {}
  };
}

const strip = v => { const { ms, where, bridgeMs, ...rest } = v; return JSON.parse(JSON.stringify(rest)); };

test('the generated worker loads the engine from the same build as the page', () => {
  const page = PAGE.match(/engine-worker\.js\?v=([\w-]+)/)?.[1];
  const engine = WORKER_SRC.match(/importScripts\('engine\.js\?v=([\w-]+)'\)/)?.[1];
  assert.ok(page && engine, 'both stamps should be present — rebuild with npm run build:web');
  assert.equal(engine, page, 'a worker importing a different engine build would answer for another version');
});

test('learning in the worker gives exactly what learning on the page gives', async () => {
  const log = [];
  const viaWorker = screen({ worker: fakeWorker({ log }) });
  await vm.runInContext('engineAnalyse()', viaWorker);
  assert.equal(vm.runInContext('ENG.status', viaWorker), 'ready', vm.runInContext('ENG.err ?? ""', viaWorker));
  assert.equal(vm.runInContext('ENG.where', viaWorker), 'worker');
  assert.deepEqual(log, ['build']);

  const onPage = screen();
  await vm.runInContext('engineAnalyse()', onPage);
  assert.equal(vm.runInContext('ENG.where', onPage), 'page');

  for (const k of ['rung', 'shadow', 'pairs'])
    assert.deepEqual(JSON.parse(vm.runInContext(`JSON.stringify(ENG.${k})`, viaWorker)),
                     JSON.parse(vm.runInContext(`JSON.stringify(ENG.${k})`, onPage)), `${k} differs`);
});

test('scoring in the worker gives exactly what scoring on the page gives', async () => {
  const tags = { 'ar-House0': { tags: [['house', 100]] }, 'ar-Amb0': { tags: [['ambient', 100]] } };
  const viaWorker = screen({ tags, worker: fakeWorker() });
  await vm.runInContext('engineValidate()', viaWorker);
  const w = JSON.parse(vm.runInContext('JSON.stringify(ENG.val)', viaWorker));
  assert.ok(!w.error, w.error);
  assert.equal(w.where, 'worker');

  const onPage = screen({ tags });
  await vm.runInContext('engineValidate()', onPage);
  const p = JSON.parse(vm.runInContext('JSON.stringify(ENG.val)', onPage));
  assert.equal(p.where, 'page');
  assert.ok(w.mine.scored > 0 && w.base, 'both engines should actually have been scored');
  assert.deepEqual(strip(w), strip(p));
});

test('a mirror playlist is excluded in the worker exactly as on the page', async () => {
  // The worker cannot call isMirrorPlaylist — it reads the page's settings — so
  // the page sends the ids. Get that wrong and a record-of-everything playlist
  // floods the worker's graph while the page's stays clean.
  const lib = library();
  lib.playlists.push({ id: 'p-all', name: 'All Songs',
    tracks: lib.playlists.flatMap(p => p.tracks).concat(lib.liked) });
  const isMirror = p => p?.id === 'p-all';
  const viaWorker = screen({ lib, isMirror, worker: fakeWorker() });
  const onPage = screen({ lib, isMirror });
  await vm.runInContext('engineValidate()', viaWorker);
  await vm.runInContext('engineValidate()', onPage);
  const w = JSON.parse(vm.runInContext('JSON.stringify(ENG.val)', viaWorker));
  const p = JSON.parse(vm.runInContext('JSON.stringify(ENG.val)', onPage));
  assert.equal(w.where, 'worker');
  assert.deepEqual(strip(w), strip(p));
  assert.ok(!w.mine.playlists.some(b => b.id === 'p-all'), 'the mirror must never be a destination');
});

test('a worker that cannot start falls back to the page, with the same answer', async () => {
  const s = screen({ worker: fakeWorker({ failToStart: true }) });
  await vm.runInContext('engineAnalyse()', s);
  assert.equal(vm.runInContext('ENG.status', s), 'ready');
  assert.equal(vm.runInContext('ENG.where', s), 'page');
  await vm.runInContext('engineValidate()', s);
  assert.equal(vm.runInContext('ENG.val.where', s), 'page');
  assert.ok(!vm.runInContext('ENG.val.error', s));
  // And the screen must stop promising it runs in the background.
  vm.runInContext('ENG.valRunning = true', s);
  assert.match(vEngine(s), /page will freeze/);
});

test('the score can be copied as plain text that names no track or artist', async () => {
  const tags = { 'ar-House0': { tags: [['house', 100]] } };
  const s = screen({ tags, worker: fakeWorker() });
  await vm.runInContext('engineAnalyse()', s);
  await vm.runInContext('engineValidate()', s);
  const html = vEngine(s);
  assert.match(html, /data-act="copy"/);

  const text = ENGINE_SCREEN.summary(ctxOf(s));
  assert.match(text, /This engine: top-1 \d+%, top-3 \d+%/);
  assert.match(text, /Today's engine: top-1 \d+%/);
  assert.match(text, /Rung: /);
  assert.match(text, /in the background/);
  assert.ok(!/undefined|NaN|\[object Object\]/.test(text), text);
  // Counts and the listener's own playlist names, never what is in them.
  assert.ok(!/Track \w+|House0|Amb0/.test(text), 'the summary must not leak track or artist names');
});

test('the weakest playlists are named, weakest first, and only with enough tracks to judge', async () => {
  const s = screen({ worker: fakeWorker() });
  await vm.runInContext('engineAnalyse()', s);
  await vm.runInContext('engineValidate()', s);
  const weak = JSON.parse(JSON.stringify(ENGINE_SCREEN.weakBuckets(vm.runInContext('ENG.val', s), vm.runInContext('LIB', s))));
  assert.ok(weak.length > 0, 'the fixture has three playlists with enough tracks');
  for (const b of weak) {
    assert.ok(b.n >= 5);
    assert.ok(['Tech House', 'Ambient', 'Late Night'].includes(b.name), `named by the listener's own name: ${b.name}`);
  }
  for (let i = 1; i < weak.length; i++) assert.ok(weak[i - 1].inTop3 <= weak[i].inTop3);
  assert.match(vEngine(s), /Playlists it understands least/);
});


/* ---------- genre playlists only ---------- */

test('the engine files only into playlists that take suggestions', async () => {
  // "Late Night" is not a genre playlist: it must never be offered, by either
  // path, and the score must not count it as a right answer.
  const lib = library();
  const cfg = { 'p-house': { target: true }, 'p-amb': { target: true }, 'p-late': { target: false } };
  for (const worker of [null, fakeWorker()]) {
    const s = screen({ lib, cfg, ...(worker ? { worker } : {}) });
    await vm.runInContext('engineAnalyse()', s);
    const dest = JSON.parse(vm.runInContext('JSON.stringify([...ENG.space.destinations.keys()].sort())', s));
    assert.deepEqual(dest, ['p-amb', 'p-house'], worker ? 'worker' : 'page');
    await vm.runInContext('engineValidate()', s);
    const v = JSON.parse(vm.runInContext('JSON.stringify(ENG.val)', s));
    assert.ok(!v.mine.playlists.some(b => b.id === 'p-late'), 'never scored as a destination');
  }
});

test('changing which playlists take suggestions rebuilds rather than reusing the cache', async () => {
  const lib = library();
  const s = screen({ lib });
  await vm.runInContext('engineAnalyse()', s);
  vm.runInContext('CFG["p-late"].target = false; ENG.status = "idle"; ENG.space = null;', s);
  await vm.runInContext('engineAnalyse()', s);
  assert.equal(vm.runInContext('ENG.from', s), 'built', 'a space built for other playlists answers another question');
  assert.ok(!vm.runInContext('ENG.space.destinations.has("p-late")', s));
});

test('with no genre playlists the screen says where to mark some, instead of an empty result', () => {
  const lib = library();
  const s = screen({ lib, cfg: Object.fromEntries(lib.playlists.map(p => [p.id, { target: false }])) });
  const html = vEngine(s);
  assert.match(html, /No genre playlists yet/);
  assert.match(html, /data-act="lists"/);
});

/* ---------- similar artists (docs/SMARTER-GENRES-PLAN.md, phase 0) ----------
 *
 * The page reaches Deezer through a sandboxed JSONP frame and Wikidata and
 * ListenBrainz through fetch. Neither exists here, so both are replaced with
 * stubs that answer from the fixture: each artist's "related" list is the rest
 * of its own family. What is under test is the screen — that it gathers for the
 * right tracks, scores both ways, remembers what it was told, and says what
 * happened — not the network.
 */
function lookups(s, { lib = library() } = {}) {
  const calls = { deezer: [], json: [] };
  const byIsrc = new Map(), ids = new Map();
  for (const t of [...lib.playlists.flatMap(p => p.tracks), ...lib.liked]) byIsrc.set(t.isrc, t);
  const idOf = name => { if (!ids.has(name)) ids.set(name, 100 + ids.size); return ids.get(name); };
  const family = name => name.replace(/\d+$/, '');
  s.deezerJsonp = async url => {
    calls.deezer.push(url);
    const isrc = url.match(/isrc:([A-Z0-9]+)/)?.[1];
    if (isrc) {
      const t = byIsrc.get(isrc);
      if (!t) return { error: { code: 800, message: 'no data' } };
      const name = t.artists[0].name;
      return { id: 1, isrc, artist: { id: idOf(name), name } };
    }
    const id = Number(url.match(/artist\/(\d+)\/related/)?.[1]);
    const name = [...ids].find(([, v]) => v === id)?.[0] ?? '';
    const kin = [0, 1, 2].map(i => family(name) + i).filter(n => n !== name);
    return { data: kin.map(n => ({ id: idOf(n), name: n })) };
  };
  s.corsJson = async url => { calls.json.push(url); return url.includes('wikidata') ? { results: { bindings: [] } } : []; };
  return calls;
}

test('with similar artists on, the score shows both ways, on the same tracks', async () => {
  const s = screen({ bridge: true });
  const calls = lookups(s);
  await vm.runInContext('engineAnalyse()', s);
  await vm.runInContext('engineValidate()', s);
  const v = JSON.parse(vm.runInContext('JSON.stringify(ENG.val)', s));
  assert.ok(!v.error, v.error);
  assert.ok(v.mine.withBridge, 'the with-similar-artists score should be there');
  assert.equal(v.mine.withBridge.scored, v.mine.scored, 'both ways over the same tracks');
  assert.ok(v.mine.withBridge.coverage.asked > 0);
  assert.ok(v.mine.withBridge.coverage.withNeighbours > 0);
  assert.ok(calls.deezer.length > 0, 'Deezer is asked about each artist');
  // The fixture's artist ids are not real Spotify ids, so there is nothing
  // Wikidata could match and it is not asked at all.
  assert.equal(calls.json.length, 0);

  const html = vEngine(s);
  assert.match(html, /Adding similar artists/);
  assert.match(html, /With similar artists<\/b> — right first time/);
  assert.match(html, /not in any genre playlist yet/);
  assert.match(html, /id="bridgeToggle" checked/);

  const text = ENGINE_SCREEN.summary(ctxOf(s));
  assert.match(text, /With similar artists: top-1 \d+%, top-3 \d+%/);
  assert.match(text, /Never-filed artists: \d+ tracks/);
  assert.match(text, /Similar-artist coverage: \d+ artists looked up/);
  assert.match(text, /Phase 0: /);
  assert.ok(!/undefined|NaN|\[object Object\]/.test(text), text);
  assert.ok(!/Track \w+|House0|Amb0/.test(text), 'the summary must not leak track or artist names');
});

test('with tags and similar artists, the score blends the two and keeps the fit for the File screen', async () => {
  const s = screen({ bridge: true, tags: { 'ar-House0': { tags: [['house', 100]] }, 'ar-Amb0': { tags: [['ambient', 100]] } } });
  lookups(s);
  await vm.runInContext('engineAnalyse()', s);
  await vm.runInContext('engineValidate()', s);
  const v = JSON.parse(vm.runInContext('JSON.stringify(ENG.val)', s));
  assert.ok(!v.error, v.error);
  assert.ok(v.blend, 'docs/SMARTER-GENRES-PLAN.md phase 1: a blended line');
  assert.equal(v.blend.scored, v.mine.scored, 'over the same tracks');
  assert.equal(v.blend.withBridge, true);
  assert.equal(v.base.rows, undefined, 'the tag rows were only for the fit');
  const kept = vm.runInContext('idb.get("engine-blend")', s);
  assert.equal(kept.weight, v.blend.weight);
  assert.equal(kept.beatsTags, v.blend.beatsTags);
  assert.match(vEngine(s), /Today’s engine and this one, together/);
  const text = ENGINE_SCREEN.summary(ctxOf(s));
  assert.match(text, /Blended \(tags [\d.]+ \+ this engine with similar artists\): top-1 \d+%, top-3 \d+%/);
  assert.match(text, /Phase 1: /);
  assert.ok(!/undefined|NaN|\[object Object\]/.test(text), text);
  // Forgetting the engine forgets the fit too.
  await ENGINE_SCREEN.actions.reset(ctxOf(s));
  assert.equal(vm.runInContext('idb.get("engine-blend")', s), null);
});

test('what similar artists were found is remembered, so the next score asks nobody', async () => {
  const s = screen({ bridge: true });
  const calls = lookups(s);
  await vm.runInContext('engineValidate()', s);
  const first = calls.deezer.length + calls.json.length;
  assert.ok(first > 0);
  assert.ok(vm.runInContext('idb.get("bridge-raw")', s)?.raw, 'the answers are kept on the device');
  await vm.runInContext('engineValidate()', s);
  assert.equal(calls.deezer.length + calls.json.length, first, 'a second run within the TTL asks nothing');
  assert.ok(vm.runInContext('ENG.val.bridgeStats.fromCache', s) > 0);
});

test('with similar artists, the worker gives exactly what the page gives', async () => {
  const viaWorker = screen({ bridge: true, worker: fakeWorker() });
  lookups(viaWorker);
  await vm.runInContext('engineValidate()', viaWorker);
  const onPage = screen({ bridge: true });
  lookups(onPage);
  await vm.runInContext('engineValidate()', onPage);
  const w = JSON.parse(vm.runInContext('JSON.stringify(ENG.val)', viaWorker));
  const p = JSON.parse(vm.runInContext('JSON.stringify(ENG.val)', onPage));
  assert.equal(w.where, 'worker');
  assert.equal(p.where, 'page');
  assert.ok(w.mine.withBridge, 'the bridge must reach the worker');
  assert.deepEqual(strip(w), strip(p));
});

test('a lookup that fails costs the comparison, never the score', async () => {
  const s = screen({ bridge: true });
  s.engineBridge = async () => { throw new Error('offline'); };
  await vm.runInContext('engineAnalyse()', s);
  await vm.runInContext('engineValidate()', s);
  const v = JSON.parse(vm.runInContext('JSON.stringify(ENG.val)', s));
  assert.ok(!v.error && v.mine.scored > 0, 'scored anyway');
  assert.equal(v.mine.withBridge, undefined);
  assert.match(vEngine(s), /couldn't be looked up\s+\(offline\)/);
  assert.match(ENGINE_SCREEN.summary(ctxOf(s)), /Similar artists: lookup failed \(offline\)/);
});

test('switched off, it asks nobody and says so', async () => {
  const s = screen();
  const calls = lookups(s);
  await vm.runInContext('engineAnalyse()', s);
  await vm.runInContext('engineValidate()', s);
  assert.equal(calls.deezer.length + calls.json.length, 0);
  assert.equal(vm.runInContext('ENG.val.mine.withBridge', s), undefined);
  assert.match(ENGINE_SCREEN.summary(ctxOf(s)), /Similar artists: switched off/);
  assert.match(vEngine(s), /id="bridgeToggle" (?!checked)/);
});

test('the Deezer frame is sandboxed without same-origin, and both sides pin the host', () => {
  const src = SCREEN();
  assert.match(src, /setAttribute\('sandbox', 'allow-scripts'\)/);
  assert.ok(!/allow-same-origin/.test(src), 'same-origin would hand Deezer\'s script this page\'s storage');
  assert.match(src, /e\.source !== parent \|\| !host\.test\(m\.url\)/, 'the frame checks who asked and for what');
  assert.match(src, /if \(e\.source !== f\.contentWindow\) return;/, 'the page only listens to its own frame');
  assert.match(src, /BetterfyDeezer\.isDeezerApiUrl\(url\)/, 'the page checks the address before sending it');
});

/* ---------- how sure it may sound (docs/SMARTER-GENRES-PLAN.md, phase 2) ---------- */

test('scoring calibrates, keeps the calibration, and drops the raw rows', async () => {
  const s = screen();
  await vm.runInContext('engineAnalyse()', s);
  await vm.runInContext('engineValidate()', s);
  const v = JSON.parse(vm.runInContext('JSON.stringify(ENG.val)', s));
  assert.ok(!v.error, v.error);
  assert.equal(v.mine.rows, undefined, 'the per-track rows are for fitting, not for keeping in the result');
  const c = JSON.parse(vm.runInContext('JSON.stringify(ENG.calib)', s));
  assert.equal(c.base.checked.n, v.mine.scored, 'checked on every scored track, each from the other half');
  assert.ok(vm.runInContext('idb.get(CAL_KEY)', s), 'remembered on the device');

  const html = vEngine(s);
  assert.match(html, /How sure it is, checked/);
  assert.match(html, /Short list/);
  assert.match(html, /Not sure/);
  const text = ENGINE_SCREEN.summary(ctxOf(s));
  assert.match(text, /How sure: (confident|confident: none earned yet)/);
  assert.ok(!/undefined|NaN|\[object Object\]/.test(text), text);
});

test('once calibrated, every compared track gets a checked answer, not a raw percentage', async () => {
  const s = screen();
  await vm.runInContext('engineAnalyse()', s);
  assert.equal(vm.runInContext('ENG.shadow.decided', s), null, 'no calibration yet, no claims');
  await vm.runInContext('engineValidate()', s);
  const sh = JSON.parse(vm.runInContext('JSON.stringify(ENG.shadow)', s));
  assert.ok(sh.decided, 'scoring should have decorated the comparison');
  assert.equal(sh.decided.confident + sh.decided.choose + sh.decided.unsure,
               sh.rows.filter(r => r.decision).length);
  const html = vEngine(s);
  assert.match(html, /Confident · short list · not sure/);
  assert.match(html, /tag ok">confident|tag">probably|tag warn">pick one|<i>not sure<\/i>/);
});

test('a calibration is reused for the same library, and not for a different question', async () => {
  const s = screen();
  await vm.runInContext('engineAnalyse()', s);
  await vm.runInContext('engineValidate()', s);
  // Same library, same genre playlists: a fresh analysis picks it up again.
  vm.runInContext('ENG.calib = null', s);
  await vm.runInContext('engineAnalyse()', s);
  assert.ok(vm.runInContext('ENG.calib', s), 'reloaded from the device');
  // Fewer genre playlists is a different question: the old answer is not reused.
  vm.runInContext('ENG.calib = null; CFG["p-late"].target = false', s);
  await vm.runInContext('engineAnalyse()', s);
  assert.equal(vm.runInContext('ENG.calib', s), null);
});

test('decisions read as words a person would say', () => {
  const s = screen();
  const d = (kind, ...names) => ENGINE_SCREEN.decisionHtml({ kind, playlists: names.map(n => ({ id: n, name: n })) }, s.esc);
  assert.match(d('confident', 'Jungle'), /<b>Jungle<\/b> <span class="tag ok">confident/);
  assert.match(d('choose', 'Jungle'), /<b>Jungle<\/b> <span class="tag">probably/);
  assert.match(d('choose', 'Jungle', 'DnB'), /<b>Jungle<\/b> or <b>DnB<\/b> <span class="tag warn">pick one/);
  assert.equal(d('unsure'), '<i>not sure</i>');
  assert.match(d('choose', '<script>'), /&lt;script&gt;/, 'names are escaped');
});

test('forgetting also forgets the calibration', async () => {
  const s = screen();
  await vm.runInContext('engineAnalyse()', s);
  await vm.runInContext('engineValidate()', s);
  await ENGINE_SCREEN.actions.reset(ctxOf(s));
  assert.equal(vm.runInContext('ENG.calib', s), null);
  assert.equal(vm.runInContext('idb.get(CAL_KEY)', s), null);
});

test("the screen's actions are wired: go, validate and lists call the page, the tick writes the setting", async () => {
  const s = screen({ bridge: true });
  const seen = [];
  const c = { ...ctxOf(s), engineAnalyse: () => seen.push('go'), engineValidate: () => seen.push('validate'),
              go: v => seen.push('go:' + v) };
  ENGINE_SCREEN.actions.go(c); ENGINE_SCREEN.actions.validate(c); ENGINE_SCREEN.actions.lists(c);
  assert.deepEqual(seen, ['go', 'validate', 'go:lists']);
  ENGINE_SCREEN.actions.bridgeToggle(c, { checked: false });
  assert.equal(c.LS.getItem('bf_bridge_off'), '1');
  ENGINE_SCREEN.actions.bridgeToggle(c, { checked: true });
  assert.equal(c.LS.getItem('bf_bridge_off'), null);
});

test('Copy results writes the summary to the clipboard, and falls back to share, then a prompt', async () => {
  const s = screen();
  await vm.runInContext('engineAnalyse()', s);
  await vm.runInContext('engineValidate()', s);
  const base = ctxOf(s);
  const text = ENGINE_SCREEN.summary(base);
  const copied = [];
  await ENGINE_SCREEN.actions.copy({ ...base, navigator: { clipboard: { writeText: async t => copied.push(t) } } });
  assert.deepEqual(copied, [text]);
  const shared = [];
  await ENGINE_SCREEN.actions.copy({ ...base, navigator: { clipboard: { writeText: async () => { throw new Error('no'); } },
                                                          share: async o => shared.push(o.text) } });
  assert.deepEqual(shared, [text]);
  const asked = [];
  await ENGINE_SCREEN.actions.copy({ ...base, navigator: {}, prompt: (m, t) => asked.push(t) });
  assert.deepEqual(asked, [text]);
});

/* ---------- weights fitted to the account's filing (core/validate/weights.mjs) ---------- */

const shadowOf = s => JSON.parse(vm.runInContext('JSON.stringify(ENG.shadow)', s));

test('the Score run fits this engine\'s weights, shows them beside the defaults, and keeps them', async () => {
  const s = screen({ bridge: true, tags: { 'ar-House0': { tags: [['house', 100]] }, 'ar-Amb0': { tags: [['ambient', 100]] } } });
  lookups(s);
  await vm.runInContext('engineAnalyse()', s);
  await vm.runInContext('engineValidate()', s);
  const v = JSON.parse(vm.runInContext('JSON.stringify(ENG.val)', s));
  assert.ok(!v.error, v.error);
  assert.ok(v.weights?.plain, 'a fit for the engine alone');
  assert.ok(v.weights.bridge, 'and one with similar artists');
  assert.equal(v.weights.plain.default.top1, v.mine.top1, 'its default is the headline number');
  assert.equal(v.weights.bridge.default.top1, v.mine.withBridge.top1);
  assert.equal(v.mine.partRows, undefined, 'the per-track components stay behind');
  assert.equal(v.weights.plain.rows, undefined, 'and the calibration rows are dropped once used');
  assert.equal(v.weights.plain.byFold, undefined);
  const kept = JSON.parse(vm.runInContext('JSON.stringify(idb.get("engine-weights"))', s));
  assert.equal(kept.stamp, vm.runInContext('wfitStamp()', s));
  assert.deepEqual(kept.targets, JSON.parse(vm.runInContext('JSON.stringify(engineTargets())', s)));
  assert.deepEqual(kept.plain.weights, v.weights.plain.weights);
  assert.equal(kept.plain.use, v.weights.plain.use);
  // The blend says whether it was fitted on top of the fitted engine.
  const blendRec = vm.runInContext('idb.get("engine-blend")', s);
  assert.equal(!!blendRec.nativeFitted, !!v.blend.nativeFitted);
  assert.equal(!!v.blend.nativeFitted, !!v.weights.bridge.use);

  const html = vEngine(s);
  assert.match(html, /Weights fitted to your filing/);
  assert.match(html, /with weights fitted to your filing/);
  const text = ENGINE_SCREEN.summary(ctxOf(s));
  assert.match(text, /This engine, weights fitted to your filing: top-1 \d+%, top-3 \d+% \(default weights \d+% \/ \d+%\); artist graph (×[\d.]+|off), label/);
  assert.match(text, /With similar artists, weights fitted: top-1 \d+%/);
  assert.ok(!/undefined|NaN|\[object Object\]/.test(text), text);

  // "Forget and learn again" forgets the fit too.
  await ENGINE_SCREEN.actions.reset(ctxOf(s));
  assert.equal(vm.runInContext('idb.get("engine-weights")', s), null);
  assert.equal(vm.runInContext('fittedWeights("plain")', s), null);
});

test('the worker and the page fit the same weights', async () => {
  const viaWorker = screen({ bridge: true, worker: fakeWorker() });
  lookups(viaWorker);
  await vm.runInContext('engineValidate()', viaWorker);
  const onPage = screen({ bridge: true });
  lookups(onPage);
  await vm.runInContext('engineValidate()', onPage);
  const w = JSON.parse(vm.runInContext('JSON.stringify(ENG.val.weights)', viaWorker));
  const p = JSON.parse(vm.runInContext('JSON.stringify(ENG.val.weights)', onPage));
  assert.ok(w?.plain);
  assert.deepEqual(w, p);
});

test('without a fit that earned its place, the comparison is byte-identical to the default engine', async () => {
  const fresh = screen();
  await vm.runInContext('engineAnalyse()', fresh);
  const today = shadowOf(fresh);
  const page = s => vEngine(s).replace(/learned in \d+ms/, 'learned in —');
  const html = page(fresh);
  const fit = (s, over) => ({ stamp: vm.runInContext('wfitStamp()', s), targets: vm.runInContext('engineTargets()', s),
    plain: { use: true, weights: { ...vm.runInContext('BetterfyIntrinsic.WEIGHTS', s), graph: 8, minutes: 0, era: 0 } }, ...over });
  const cases = [
    s => ({ ...fit(s), plain: { ...fit(s).plain, use: false } }),   // fitted, but not a point ahead
    s => fit(s, { stamp: 'another-engine' }),                       // another engine version
    s => fit(s, { targets: ['p-other'] }),                          // other genre playlists
  ];
  for (const make of cases) {
    const s = screen();
    vm.runInContext('engineLoad()', s);
    s.idb.set('engine-weights', make(s));
    await vm.runInContext('engineAnalyse()', s);
    assert.deepEqual(shadowOf(s), today, JSON.stringify(make(s)).slice(0, 80));
    assert.equal(page(s), html);
    assert.equal(vm.runInContext('fittedWeights("plain")', s), null);
  }
  // And one that did: the comparison is made with it.
  const s = screen();
  s.idb.set('engine-weights', fit(s));
  await vm.runInContext('engineAnalyse()', s);
  assert.equal(vm.runInContext('fittedWeights("plain").graph', s), 8);
  const opts = vm.runInContext('withFittedWeights({ limit: 3 }, "plain")', s);
  assert.equal(opts.weights.graph, 8);
  assert.equal(vm.runInContext('withFittedWeights({ limit: 3 }, "bridge").weights', s), undefined);
});

test('the Engine screen has no inline style, and one small "Run again now" in place of Score and Score + Tune (DESIGN-PLAN L5, A4)', () => {
  const src = readFileSync(new URL('../web/screens/engine.mjs', import.meta.url), 'utf8');
  assert.equal((src.match(/style="/g) ?? []).length, 0);
  assert.match(src, /<button class="b sm" data-act="scoreTune"/);
  assert.ok(!/data-act="validate"/.test(src), 'no separate Score button');
  assert.ok(!/>Score \+ Tune</.test(src), 'no separate Score + Tune button');
  assert.match(src, /'Run again now' : 'Run now'/);
  assert.ok(!/App icon/.test(PAGE.split('<script>')[0]), 'the App icon preview is cut (C7)');
});
