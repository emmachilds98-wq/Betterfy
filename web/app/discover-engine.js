/* ---------- discovery: new by construction ----------
 *
 * What you listen to is not the same as what you own. A playlist filed two
 * years ago and never played since should not steer a discovery run as hard as
 * an artist you had on all last month — so the seeds are weighted by Spotify's
 * three listening windows and your recent plays, with the filed library behind
 * them as a floor rather than as the whole story. Seeding from one playlist
 * instead gives you that playlist's radio.
 */
async function listeningSeeds() {
  const { topWindows, recentArtists, topTracks = [], recentTracks = [] } = await fetchListeningRaw();
  // The library as a floor, scaled by the biggest count so that one enormous
  // playlist cannot outvote a month of actually playing something.
  const libraryArtists = [];
  for (const p of LIB.playlists) { if (isMirrorPlaylist(p)) continue;
    for (const t of p.tracks) for (const a of t.artists ?? []) libraryArtists.push(a.name); }
  // Liked songs count towards the floor too — the Node side (listening.mjs)
  // has always included them, and leaving them out here meant the two builds
  // weighted the same library differently.
  for (const t of LIB.liked ?? []) for (const a of t.artists ?? []) libraryArtists.push(a.name);
  // Four weeks of the listening diary, once it has more than the last 50 plays, in
  // recently-played's place: the same weight in total, shared by real play counts.
  const dw = typeof diaryListening === 'function' ? await diaryListening() : null;
  const weights = listeningWeights({ topWindows, recentArtists: dw ? [] : recentArtists, libraryArtists });
  if (dw) addWeights(weights, dw.artists);
  // Artists in playlists you follow but don't own: at most half the library floor's top weight.
  if (typeof followedArtistWeights === 'function') addWeights(weights, followedArtistWeights());

  // Stashed for getListening() — Discovery, the tag-gap fetch and the Tidy
  // screen's "you play this a lot" note all read the same one fetch.
  const shortTerm = topWindows.find(w => w.range === 'short_term')?.items ?? [];
  // Track-level listening too (File's queue order): plays of the song itself,
  // not only of its artist. Counts from /me/top/tracks and recently-played.
  LISTENING_CACHE = { weights, recentlyActive: new Set([...shortTerm, ...recentArtists]),
                      tracks: dw ? addWeights(trackWeights({ topTracks }), dw.tracks) : trackWeights({ topTracks, recentTracks }) };
  return weights;
}

// Most recent window counts for most, but the long one still counts: taste
// is not only what happened this month. Kept aside so getListening() below
// can reuse the same raw fetch for the recently-active set, rather than
// hitting Spotify a second time for it.
//
// This costs four calls (three top-artists windows plus recently-played), and
// LISTENING_CACHE above only saves the second and third caller *within one
// page session* — every fresh load spent all four again, even one minute
// later, for a signal that barely moves within a few hours. Cached in
// IndexedDB with a TTL for exactly that reason. /me/top/tracks (three windows)
// rides on the same cache; an entry cached before it existed simply has none.
const LISTENING_TTL = 24 * 60 * 60 * 1000;
/* Searches Discover makes to find a pick on Spotify: a track's search answer
 * hardly moves in a fortnight, and a second Discover run on the same seeds used
 * to spend the same thirty to sixty searches again (auth.js spCached). */
const SEARCH_TTL = 14 * 864e5;
async function fetchListeningRaw() {
  const cached = await idb.get('listening_raw');
  if (cached && Date.now() - cached.at < LISTENING_TTL) return cached.data;

  const topWindows = [];
  let anyFailure = false;
  for (const [range, weight] of [['short_term', 3], ['medium_term', 2], ['long_term', 1.5]]) {
    try {
      const r = await sp(`/me/top/artists?limit=50&time_range=${range}`);
      topWindows.push({ range, weight, items: (r?.items ?? []).map(a => a.name),
                        ids: (r?.items ?? []).map(a => ({ id: a.id, name: a.name })) });
    } catch { anyFailure = true; }
  }
  // Same windows and weights as the artists. Its own failure is not fatal and
  // not cached as empty: File just orders by artist until it answers.
  const topTracks = [];
  for (const [range, weight] of [['short_term', 3], ['medium_term', 2], ['long_term', 1.5]]) {
    try {
      const r = await sp(`/me/top/tracks?limit=50&time_range=${range}`);
      topTracks.push({ range, weight, items: (r?.items ?? []).map(t => t.id).filter(Boolean) });
    } catch { anyFailure = true; }
  }
  let recentArtists = [], recentTracks = [], recentWho = [];
  try {
    const r = await sp('/me/player/recently-played?limit=50');
    recentArtists = (r?.items ?? []).flatMap(p => (p.track?.artists ?? []).map(a => a.name));
    recentWho = (r?.items ?? []).map(p => ({ artists: (p.track?.artists ?? []).map(a => ({ id: a.id, name: a.name })) }));
    recentTracks = (r?.items ?? []).map(p => p.track?.id).filter(Boolean);
    // The same answer goes into the listening diary (diary.js), at no extra request.
    if (typeof diaryRecord === 'function') diaryRecord(r?.items ?? []).catch(() => 0);
    if (typeof diaryMarkRead === 'function') diaryMarkRead();
  } catch { anyFailure = true; }

  const data = { topWindows, recentArtists, topTracks, recentTracks, recentWho };
  // A genuine failure keeps no cache, so the next call asks Spotify again
  // rather than freezing a partial or empty answer for the whole TTL — the
  // same principle syncLibrary already applies to a playlist Spotify refused.
  if (!anyFailure) await idb.set('listening_raw', { at: Date.now(), data });
  return data;
}

// Memoized for the session: whichever feature asks first (Discovery, the
// Playlists tag-gap fetch, or opening Tidy) pays for the fetch; everyone
// else reads the cache instead of hitting Spotify again. LISTENING_PENDING
// collapses two callers racing to be first into one fetch, not two.
let LISTENING_CACHE = null, LISTENING_PENDING = null;
async function getListening() {
  if (LISTENING_CACHE) return LISTENING_CACHE;
  LISTENING_PENDING ??= listeningSeeds();
  await LISTENING_PENDING;
  LISTENING_PENDING = null;
  return LISTENING_CACHE;
}

/** Artist weights for one playlist — its own radio, ignoring everything else. */
function playlistSeeds(pl) {
  const w = new Map();
  for (const t of pl.tracks) for (const a of t.artists ?? []) w.set(a.name, (w.get(a.name) ?? 0) + 1);
  return w;
}

/** The top artists to ask Last.fm about, scaled so none is worth nothing. */
function rankSeeds(weights, n = 40) {
  const top = [...weights].sort((a, b) => b[1] - a[1]).slice(0, n);
  const most = top[0]?.[1] || 1;
  return top.map(([name, x]) => ({ name, w: 0.35 + 0.65 * (x / most) }));
}

/* What this account has told Discover: artists passed on (never offered again) and
 * artists liked or added from it (extra seeds next run). Kept in this browser's
 * storage only: not synced, not shared with any other account. */
const DISC_MEM_KEY = 'bf_disc_mem';
const DISC_MEM_CAP = 500;
function discMemory() {
  try {
    const m = JSON.parse(LS.getItem(DISC_MEM_KEY) || '{}');
    return { pass: Array.isArray(m.pass) ? m.pass : [], like: Array.isArray(m.like) ? m.like : [] };
  } catch { return { pass: [], like: [] }; }
}
/** Remember an artist as `pass` or `like` (names, as shown on the card); a pass cancels a like and the reverse. */
function discRemember(kind, name) {
  const key = norm(name ?? '');
  if (!key || (kind !== 'pass' && kind !== 'like')) return;
  const m = discMemory(), other = kind === 'pass' ? 'like' : 'pass';
  m[other] = m[other].filter(x => x !== key);
  m[kind] = [...m[kind].filter(x => x !== key), key].slice(-DISC_MEM_CAP);
  try { LS.setItem(DISC_MEM_KEY, JSON.stringify(m)); } catch {}
}
/** Liked/added artists as extra seeds: each worth half the strongest seed, on top of whatever listening says. */
function discBoostLiked(weights, liked) {
  if (!liked.length) return weights;
  const lead = Math.max(1, ...weights.values());
  const byKey = new Map([...weights.keys()].map(n => [norm(n), n]));
  for (const k of liked) { const n = byKey.get(k); if (n != null) weights.set(n, weights.get(n) + lead * 0.5); }
  return weights;
}

/* ---------- Discover looks by itself once a day (DESIGN-PLAN §7.7 A1, provisional) ----------
 * After the radar's first read (boot.js), a quiet run from top artists and recent plays, at most
 * once a day, so Discover opens on picks; "Find more" stays for a run by hand. A quiet run never
 * covers the page with the loading screen or moves you to Discover. The last picks are kept on
 * this device so a reload opens on them, minus anything since added, owned or passed on. */
const DISC_AUTO_KEY = 'bf_disc_auto';
const DISC_PICKS_KEY = 'disc:picks';
const DISC_DAY_MS = 24 * 3600 * 1000;
let DISC_QUIET = false, DISC_BUSY = false, DISC_RESTORED = null, DISC_SAVED_AT = 0, DISC_TOPUP_AT = 0;
const DISC_LOW = 3, DISC_STALE_MS = 12 * 3600 * 1000, DISC_TOPUP_GAP_MS = 30 * 60 * 1000;
const discStage = (msg, pct) => { if (!DISC_QUIET) stage(msg, pct); };
const discBusy = () => DISC_BUSY;

/* Track ids this account added through any History entry (Discover, File, Tidy, undo-able runs): a
 * song added yesterday must not come back as a "new" pick even when the library in memory is a
 * cached copy from before the add, or holds it under a relinked id. Undone entries do not count. */
let DISC_LOGGED = new Set();
async function discLoadLogged() {
  try {
    if (typeof getLog !== 'function') return DISC_LOGGED;
    const log = (await getLog({ all: true })) ?? [];
    const ids = new Set();
    for (const x of log) {
      if (x?.op !== 'add' && x?.op !== 'add-liked') continue;
      if (x.undoneAt || log.some(u => u.op === 'undo' && u.of === x.at)) continue;
      for (const id of x.trackIds ?? []) ids.add(id);
    }
    DISC_LOGGED = ids;
  } catch { /* keep what we had */ }
  return DISC_LOGGED;
}
/** The same artist|title key discRun's ownedTrack uses. */
const discKey = (artist, title) => norm(artist ?? '') + '|' + norm(title ?? '');

/** Picks still worth showing: not owned (by id or by artist|title), not added through History, not by an artist you passed on. */
function discStillNew(picks, logged = DISC_LOGGED) {
  const have = new Set(logged), keys = new Set();
  const own = t => { if (t?.id) have.add(t.id);
    if (t?.name) keys.add(discKey(t.artists?.[0]?.name, t.name)); };
  for (const p of LIB?.playlists ?? []) for (const t of p.tracks ?? []) own(t);
  for (const t of LIB?.liked ?? []) own(t);
  const pass = new Set(discMemory().pass);
  return (picks ?? []).filter(o => o?.id && !have.has(o.id) && !keys.has(discKey(o.artist ?? o.artists?.[0]?.name, o.track))
    && !pass.has(norm(o.artist ?? '')));
}

/** Drop what is no longer new from the deck on screen, keeping the card you are looking at where it is. */
async function discRefilter() {
  if (!(S.discover ?? []).length) return false;
  await discLoadLogged();
  const d = S.discover ?? [], curId = d[Math.min(S.discAt ?? 0, d.length - 1)]?.id;
  const next = discStillNew(d);
  if (next.length === d.length) return false;
  const at = next.findIndex(o => o.id === curId);
  S.discover = next;
  S.discAt = at >= 0 ? at : Math.max(0, Math.min(S.discAt ?? 0, next.length - 1));
  discSave(); store.touch('ui.discover');
  return true;
}
// A finished library read (the incremental sync, a refresh) can show that a pick is already yours.
if (typeof store !== 'undefined' && typeof store.on === 'function') store.on('lib', () => { discRefilter(); });

/** Once per page: the last picks, back on Discover when nothing newer is there. */
function discRestore() {
  return DISC_RESTORED ??= (async () => {
    try {
      const saved = await idb.get(DISC_PICKS_KEY);
      if (!saved?.picks?.length || (S.discover ?? []).length || DISC_BUSY) return false;
      await discLoadLogged();
      if ((S.discover ?? []).length || DISC_BUSY) return false;
      const picks = discStillNew(saved.picks);
      DISC_SAVED_AT = +saved.at || 0;
      if (!picks.length) return false;
      S.discover = picks; S.discAt = 0; S.discoverFrom = saved.from ?? 'everything you listen to';
      store.touch('ui.discover');
      return true;
    } catch { return false; }
  })();
}

/** Keep the picks on this device (Settings › Your data lists the key). */
function discSave() {
  DISC_SAVED_AT = Date.now();
  try { fire(idb.set(DISC_PICKS_KEY, { at: Date.now(), from: S.discoverFrom, picks: S.discover ?? [] })); } catch { /* no storage */ }
}

/** Called by boot after the radar's first read: a quiet run, at most once a day, never on Data Saver. */
async function discAuto({ now = Date.now() } = {}) {
  if (!LIB || DISC_BUSY) return false;
  await discRestore();
  if (typeof navigator !== 'undefined' && navigator.connection?.saveData) return false;
  let last = 0;
  try { last = +LS.getItem(DISC_AUTO_KEY) || 0; } catch { /* private mode */ }
  if (now - last < DISC_DAY_MS) {
    // Between the daily runs: top up a deck that is nearly out, or whose picks are half a day old.
    const d = S.discover ?? [];
    if (d.length <= DISC_LOW || (d.length && DISC_SAVED_AT && now - DISC_SAVED_AT > DISC_STALE_MS)) return discTopUp({ now });
    return false;
  }
  try { LS.setItem(DISC_AUTO_KEY, String(now)); } catch { /* private mode */ }
  return runDiscovery(null, { quiet: true });
}

/** A quiet run whose picks go on the end of the deck: never moves the card you are on, never repeats one. */
async function discTopUp({ now = Date.now() } = {}) {
  if (!LIB || DISC_BUSY) return false;
  if (typeof navigator !== 'undefined' && navigator.connection?.saveData) return false;
  if (now - DISC_TOPUP_AT < DISC_TOPUP_GAP_MS) return false;
  DISC_TOPUP_AT = now;
  return runDiscovery(null, { quiet: true, append: true });
}

/** After a pick leaves the deck (added or passed): keep it on this device, and refill when it runs low. */
function discAfterChange() {
  discSave();
  if ((S.discover ?? []).length <= DISC_LOW) discTopUp();
}

async function runDiscovery(seedPlaylistId, { quiet = false, append = false } = {}) {
  if (DISC_BUSY) return false;
  DISC_BUSY = true; DISC_QUIET = quiet;
  if (quiet) store.touch('ui.discover');
  try { return await discRun(seedPlaylistId, quiet, append); }
  finally { DISC_BUSY = false; DISC_QUIET = false; store.touch('ui.discover'); }
}

async function discRun(seedPlaylistId, quiet, append = false) {
  // No key is not a dead end any more (CLAUDE.md: every account, Spotify
  // library alone): without one, the candidates come from Deezer's and
  // ListenBrainz's "fans also like" for the artists you play.
  const key = lfmKey();

  const ownedArtist = new Set(), ownedTrack = new Set();
  const own = t => { for (const a of t?.artists ?? []) ownedArtist.add(norm(a.name));
                     if (t?.name) ownedTrack.add(norm(t.artists?.[0]?.name ?? '') + '|' + norm(t.name)); };
  for (const p of LIB.playlists) p.tracks.forEach(own);
  LIB.liked.forEach(own);

  // A top-up also skips what the deck already shows, by artist and by song.
  if (append) for (const o of S.discover ?? []) { ownedArtist.add(norm(o.artist ?? '')); ownedTrack.add(discKey(o.artist, o.track)); }
  await discLoadLogged();

  // Artists you passed on are treated as owned: the same hard filter, so nothing downstream offers them.
  const mem = discMemory();
  for (const k of mem.pass) ownedArtist.add(k);

  const src = seedPlaylistId ? LIB.playlists.find(p => p.id === seedPlaylistId) : null;
  if (!src) discStage('Reading what you have been playing…', 0.02);
  const weights = src ? playlistSeeds(src) : await listeningSeeds();
  if (!src) discBoostLiked(weights, mem.like);
  const seeds = rankSeeds(weights);
  if (!seeds.length) { if (!quiet) toast('Nothing to seed from.'); return false; }

  let out;
  try {
    out = key ? await discoverLastfm(key, seeds, ownedArtist, ownedTrack)
              : await discoverKeyless(src, weights, ownedArtist, ownedTrack);
  } catch (e) {
    if (quiet) return false;
    $('#land').hidden = true; $('#app').hidden = false;
    toast('Couldn’t find new music: ' + (e?.message ?? e));
    go('discover');
    return false;
  }

  discStage('Finding them on Spotify…', 0.95);
  for (const o of out) {
    try {
      // The keyless path found its track on Spotify already.
      const hit = o.hit ?? (await spCached(`/search?q=${encodeURIComponent(`artist:${o.artist} track:${o.track}`)}&type=track&limit=1`, { ttl: SEARCH_TTL, slim: slimTracks })).tracks?.items?.[0];
      delete o.hit;
      if (hit) {
        o.id = hit.id; o.album = hit.album?.name; o.released = hit.album?.release_date;
        o.art = artOf(hit); o.dur = hit.duration_ms;
        o.artists = (hit.artists ?? []).map(a => ({ id:a.id, name:a.name }));
        // What a pick is heard by: the same ISRC route as every library track.
        o.isrc = hit.external_ids?.isrc ?? null;
        const lead = o.artists[0];
        if (lead && o.lfmTags?.length && !TAGS[lead.id]) TAGS[lead.id] = { tags:o.lfmTags };
      }
    } catch {}
  }
  // Score against the same gate-passed tags R.profiles/R.idf were built from
  // — a track's own vector carrying a tag the model doesn't trust would only
  // dilute its own magnitude against every centroid, never help it.
  const discTags = gateTags(TAGS, tagGate(TAGS));
  for (const o of out) {
    if (!o.id) continue;
    o.suggest = rank(o, discTags, R.profiles, R.idf, { top:3 }).map(b => ({ ...b, axis:CFG[b.id]?.axis ?? null }));
    o.tags = topTags(o, discTags, R.idf);
    o.thinData = isThinSignal(o, discTags);
  }
  if (append) {
    const d = S.discover ?? [], seen = new Set(d.map(o => o.id));
    const add = discStillNew(out.filter(o => o.id && !seen.has(o.id)));
    S.discover = [...d, ...add];     // on the end: the card you are on and its index stay put
    discSave();
    return add.length > 0;
  }
  S.discover = discStillNew(out.filter(o => o.id));
  S.discAt = 0;
  S.discoverFrom = src?.name ?? 'everything you listen to';
  S.discSound = null;
  discSave();
  if (!quiet) { $('#land').hidden = true; $('#app').hidden = false; go('discover'); }
  // Then listen to the picks, if listening is on, and re-rank the cards still
  // to come by how they sound. Nothing at all happens here otherwise.
  fire(discListen(src, weights));
  return true;
}

/** Candidates from Last.fm's similar artists and their top tracks: the path a key buys. */
async function discoverLastfm(key, seeds, ownedArtist, ownedTrack) {
  const lfm = p => fetch('https://ws.audioscrobbler.com/2.0/?' + new URLSearchParams({ ...p, api_key:key, format:'json' })).then(r => r.json());
  const cand = new Map();
  for (const [i, s] of seeds.entries()) {
    discStage(`Finding artists like ${s.name}…`, i / (seeds.length + 8));
    try {
      const r = await lfm({ method:'artist.getsimilar', artist:s.name, autocorrect:'1', limit:'50' });
      for (const a of r.similarartists?.artist ?? []) {
        if (ownsAnyOf(a.name, ownedArtist)) continue;          // the hard filter
        const c = cand.get(a.name) ?? { name:a.name, score:0, via:[] };
        c.score += (+a.match || 0) * s.w;
        if (c.via.length < 3) c.via.push(s.name);
        cand.set(a.name, c);
      }
    } catch {}
    await new Promise(r => setTimeout(r, 200));
  }

  const ranked = [...cand.values()].sort((a,b) => b.score - a.score);
  const out = [];
  for (const c of ranked) {
    if (out.length >= 30) break;
    discStage(`Checking ${c.name}…`, 0.8 + out.length/40);
    let top;
    try { top = await lfm({ method:'artist.gettoptracks', artist:c.name, limit:'4' }); } catch { continue; }
    await new Promise(r => setTimeout(r, 200));
    // The artist's own tags, so a track you do not own yet can still be ranked
    // against your playlists by the same model the inbox uses.
    let lfmTags = [];
    try {
      const tg = await lfm({ method:'artist.gettoptags', artist:c.name, autocorrect:'1' });
      lfmTags = (tg.toptags?.tag ?? []).slice(0, 20)
        .map(x => [String(x.name).toLowerCase(), +x.count || 0]).filter(([, n]) => n > 0);
    } catch {}
    await new Promise(r => setTimeout(r, 200));
    for (const t of top.toptracks?.track ?? []) {
      if (ownedTrack.has(norm(c.name) + '|' + norm(t.name))) continue;
      out.push({ artist:c.name, track:t.name, via:c.via, lfmTags }); break;
    }
  }
  return out;
}

/* ---------- Discover without a key (core/audio/discover.mjs) ----------
 * Deezer's "fans also like" and ListenBrainz's listening-session neighbours
 * for the artists you play most (or the seed playlist's), reached through the
 * ISRC and Wikidata exactly as the Engine screen's neighbour bridge is, and
 * cached under the same key, so either screen's lookups save the other's.
 * The neighbours you don't own are the candidates; Spotify search finds one
 * track by each. Keyless, and nothing to install. */
const discTracks = () => [...(LIB.liked ?? []),
  ...LIB.playlists.filter(p => !isMirrorPlaylist(p)).flatMap(p => p.tracks ?? [])];
const discWeightOf = weights => t => Math.max(0, ...(t?.artists ?? []).map(a => weights.get(a?.name) ?? 0));

async function discoverKeyless(src, weights, ownedArtist, ownedTrack) {
  discStage('Getting ready to ask who sits near your artists…', 0.03);
  await engineLoad();
  const D = BetterfyDiscover;
  const { artists, seeds } = D.seedArtists(src ? src.tracks : discTracks(), { weightOf: discWeightOf(weights), limit: 25 });
  if (!seeds.length) return [];
  let cache = null;
  try { cache = (await idb.get(BRIDGE_KEY))?.raw ?? null; } catch { /* no cache: ask everything */ }
  let last = 0;
  const { raw } = await BetterfyBridgeFetch.gatherBridge(artists, {
    deezer: deezerJsonp, json: corsJson, cache,
    onProgress: p => {
      const now = performance.now();
      if (now - last < 300) return;
      last = now;
      const name = { deezer: 'Deezer', listenbrainz: 'ListenBrainz', wikidata: 'Wikidata' }[p.stage] ?? p.stage;
      discStage(`Asking ${name} who sits near your artists… ${Math.min(p.done, p.total)} of ${p.total}`,
            0.05 + 0.6 * (p.total ? p.done / p.total : 1));
    },
  });
  try { await idb.set(BRIDGE_KEY, { at: Date.now(), raw }); } catch { /* the next run asks again */ }

  const cands = D.bridgeCandidates(raw, seeds, { isOwned: n => ownsAnyOf(n, ownedArtist), limit: 60 });
  const out = [];
  for (const c of cands) {
    if (out.length >= 30) break;
    discStage(`Finding ${c.name} on Spotify…`, 0.7 + out.length / 120);
    let r;
    try { r = await spCached(`/search?q=${encodeURIComponent(`artist:${c.name}`)}&type=track&limit=10`, { ttl: SEARCH_TTL, slim: slimTracks }); } catch { continue; }
    const hit = D.pickTrack(r?.tracks?.items ?? [], c.name,
      { isOwnedTrack: h => ownedTrack.has(norm(h.artists?.[0]?.name ?? '') + '|' + norm(h.name)) });
    if (hit) out.push({ artist: c.name, track: hit.name, via: c.via, hit });
  }
  return out;
}

/* ---------- Discover by sound (core/audio/discover.mjs) ----------
 * With listening on, the picks are heard like library tracks (ISRC → Deezer
 * preview → the model) and the cards still to come are re-ranked by how close
 * each sounds to the seed: the seed playlist's heard tracks, or the heard
 * tracks of the artists you play. A heard pick also gets sound-led playlist
 * picks (the filed tracks it sounds like vote), so a pick with no tags can
 * still be offered somewhere.
 *
 * Picks' records stay in memory, never in the library's store: they are not
 * your tracks, and the File screen's "mixes with" must not offer them. The
 * library queue pauses while picks are heard (one model, one Worker) and
 * carries on afterwards. Off, or nothing heard to compare against, and
 * Discover is exactly what it was. */
const DISC = { run: 0, ctrl: null, store: null, seed: null, seedPl: null, index: null, memb: null, done: 0, missed: 0, busy: false, again: false };

async function discListen(src, weights) {
  const run = ++DISC.run;
  if (DISC.ctrl?.running) await DISC.ctrl.stop('a new run');
  if (typeof audioSettings !== 'function' || !audioSettings().on) return;
  const picks = (S.discover ?? []).filter(o => o.isrc);
  if (!picks.length) return;
  const ahead = (S.discover ?? []).slice(S.discAt ?? 0).filter(o => o.isrc);
  try { await audioInit(); await engineLoad(); } catch { return; }
  if (run !== DISC.run || audioConnection() !== 'ok') return;
  await audioRefresh();
  const A = BetterfyAudio, D = BetterfyDiscover;
  const index = SOUND.space?.audio?.index ?? D.candidateIndex(AUDIO.records);
  const name = src?.name ?? 'what you play';
  const seed = D.seedSound(src ? src.tracks : D.weightedSeedIds(discTracks(), discWeightOf(weights), index), index);
  if (!seed.ok) {
    S.discSound = { state: 'thin', n: seed.n, need: D.DISCOVER_SOUND.minSeed, name };
    return discSoundRedraw();
  }
  // The seed playlist itself, so a pick that sounds at home in it is offered it (seedPicks).
  const seedPl = src && !isMirrorPlaylist(src) ? { id: src.id, name: src.name, axis: CFG[src.id]?.axis ?? null } : null;
  Object.assign(DISC, { seed, seedPl, index, memb: soundMembership() });

  DISC.store ??= A.openAudioStore({ indexedDB: null });
  DISC.ctrl ??= A.createAudioController({
    store: DISC.store,
    lookup: (isrc, o) => A.lookup(isrc, { jsonp: deezerJsonp, ...o }),
    fetchPreview: url => A.fetchPreview(url, { fetch: (u, init) => fetch(u, init) }),
    decode: buf => A.decodeTo16k(buf),
    loadEar: audioEars,
    dspFillPerRun: 0,
    onChange: vm => { if (vm.done > DISC.done) { DISC.done = vm.done; fire(discApply()); } },
  });
  const have = await DISC.store.getAll();
  const todo = ahead.filter(o => !have.has(o.id))
    .map(o => ({ id: o.id, isrc: o.isrc, durationMs: o.dur }));
  S.discSound = { state: 'listening', heard: 0, total: picks.length, name, n: seed.n };
  DISC.done = 0;
  await discApply();

  const resume = !!AUDIO.ctrl?.running;
  if (resume) await AUDIO.ctrl.stop('hearing Discover picks');
  try { if (todo.length) await DISC.ctrl.start(todo); }
  finally {
    if (resume && audioSettings().on) fire(audioStart({ quiet: true }));
  }
  if (run !== DISC.run) return;
  await discApply();
  if (S.discSound) S.discSound.state = 'done';
  discSoundRedraw();
}

/** Score what has been heard so far, and re-rank the cards after this one. */
async function discApply() {
  if (DISC.busy) { DISC.again = true; return; }
  DISC.busy = true;
  try {
    do {
      DISC.again = false;
      const D = BetterfyDiscover, recs = await DISC.store.getAll();
      const cand = D.candidateIndex(recs);
      const fits = D.soundFits(cand, DISC.seed);
      let heard = 0, missed = 0;
      for (const o of S.discover ?? []) {
        if (!o.isrc) continue;
        const rec = recs.get(o.id);
        if (rec?.miss) { missed++; continue; }
        const row = cand.get(o.id);
        if (!row) continue;
        heard++;
        o.fit = fits.get(o.id) ?? null;
        o.tagSuggest ??= o.suggest ?? [];
        // The fit line and the File button read the same answer: a pick that sounds at home in the
        // seed playlist is offered that playlist first (core/audio/discover.mjs seedPicks).
        o.suggest = D.seedPicks(discPicks(D.soundPlace(row.emb, DISC.index, DISC.memb), o.tagSuggest), o.fit, DISC.seedPl);
        if (globalThis.BetterfyAudio?.dspSoundVM) o.sound = audioSoundVM(rec) ?? undefined;
      }
      S.discover = D.rerank(S.discover ?? [], fits, { from: (S.discAt ?? 0) + 1 });
      if (S.discSound) Object.assign(S.discSound, { heard, missed });
    } while (DISC.again);
  } finally { DISC.busy = false; }
  discSoundRedraw();
}

/** Sound picks lead and the tag engine's best stays one key away, as on the File card. */
function discPicks(sound, tags) {
  if (!sound.length) return tags;
  const out = sound.slice(0, 2).map(sg => ({ ...sg, axis: CFG[sg.id]?.axis ?? null, evidence: { sound: sg.score } }));
  for (const sg of [...tags, ...sound.slice(2)]) {
    if (out.length >= 3) break;
    if (!out.some(o => o.id === sg.id)) out.push(sg);
  }
  return out;
}

/** Redraw the "by sound" line in place: the card under it may be playing. */
function discSoundRedraw() {
  if (view !== 'discover') return;
  const el = document.getElementById('discSnd');
  if (el) el.outerHTML = discSoundLine();
  else store.touch('ui.discover');
}

/** The discovery currently on the card. */
function discAt() {
  const d = S.discover ?? [];
  return d.length ? d[Math.min(S.discAt ?? 0, d.length - 1)] : null;
}

/* The "by sound" pieces of the Discover screen. Each draws nothing at all
 * without sound data, so the card is byte for byte what it was before
 * (test/fixtures/ui4/discover-*.html). */
const discListenOn = () => typeof audioSettings === 'function' && audioSettings().on === true;
function discSoundLine() {
  const s = S.discSound;
  if (!s) return '';
  const name = esc(s.name);
  if (s.state === 'thin') return `<p class="why discsnd" id="discSnd">Not ranked by sound yet: ${s.n} of ${name}’s tracks ${s.n === 1 ? 'has' : 'have'} been heard, and it takes ${s.need} to compare against. Listening carries on in the background.</p>`;
  const missed = s.missed ? ` ${s.missed} had no preview to hear.` : '';
  if (s.state === 'listening') return `<p class="why discsnd" id="discSnd"><span class="tag snd">by sound</span> Listening to the picks: ${s.heard} of ${s.total} heard so far.${missed} The cards after this one move up or down by how close they sound to ${name}.</p>`;
  return `<p class="why discsnd" id="discSnd"><span class="tag snd">by sound</span> Ranked by how close they sound to ${name}: ${s.heard} of ${s.total} picks heard.${missed}</p>`;
}
/** How close the pick on the card sounds to the seed, in words. '' until it has been heard. */
function discFitHTML(t) {
  const f = t?.fit?.fit;
  if (!Number.isFinite(f)) return '';
  const name = esc(S.discSound?.name ?? S.discoverFrom ?? 'the seed');
  const [cls, say] = f >= 0.75 ? ['hi', `Sounds right at home in ${name}`]
    : f >= 0.45 ? ['mid', `Close to ${name}’s sound`]
    : f >= 0.2 ? ['lo', `On the edge of ${name}’s sound`]
    : ['out', `Doesn’t sound much like ${name}`];
  const near = (t.fit.near ?? []).slice(0, 2).map(id => typeof soundTrackName === 'function' ? soundTrackName(id) : null)
    .filter(x => x?.title).map(x => `${esc(x.title)} — ${esc(x.artist)}`);
  return `<div class="discfit ${cls}" title="${(f * 100).toFixed(0)}% — 100% is as close as ${name}’s own tracks are to each other"><span class="tag snd">by sound</span> ${say}${near.length ? `<span class="sub">closest: ${near.join('; ')}</span>` : ''}</div>`;
}
