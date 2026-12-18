/* ---------- On vinyl: the fetch half (screen: web/screens/vinyl.mjs) ----------
 * Your albums come from LIB (liked songs and playlists), nothing new from Spotify.
 * Prices come from Discogs with your own token: one search per album for its vinyl
 * pressings, then /marketplace/stats for up to three of them. Discogs allows 60
 * requests a minute with a token, so calls are spaced ~1.1 s apart (as sync-tags.js
 * does) and a check runs a batch at a time, only when you tap. Answers are kept in
 * IndexedDB ('vinyl') for three days. Optional and silent for anyone without a token. */
const VINYL = { who: null, results: null, busy: false, stop: false, err: null, now: null, done: 0, want: 0 };
let VINYL_ALBUMS = { lib: null, n: -1, top: null, list: [] };

function vinylAlbums() {
  if (!LIB) return [];
  const V = BetterfyScreens.vinyl;
  const n = (LIB.liked?.length ?? 0) + (LIB.playlists?.length ?? 0);
  const topData = typeof TOP !== 'undefined' ? TOP.data : null;
  if (VINYL_ALBUMS.lib === LIB && VINYL_ALBUMS.n === n && VINYL_ALBUMS.top === topData) return VINYL_ALBUMS.list;
  const topIds = topData ? new Set(Object.values(topData).flat().map(t => t?.id).filter(Boolean)) : null;
  const list = V.albumsFromLibrary({ liked: LIB.liked ?? [], playlists: LIB.playlists ?? [],
    isMirror: p => (typeof isMirrorPlaylist === 'function' ? isMirrorPlaylist(p) : false), topIds });
  VINYL_ALBUMS = { lib: LIB, n, top: topData, list };
  return list;
}

let VINYL_LOADING = null;
function vinylEnsure() {
  if (VINYL.results || VINYL_LOADING) return;
  VINYL_LOADING = idb.get('vinyl').then(c => {
    const now = Date.now(), fresh = {};
    for (const [k, r] of Object.entries(c?.v === 2 ? c.results ?? {} : {}))
      if (r && now - (r.at ?? 0) < BetterfyScreens.vinyl.FRESH_MS && r.status !== 'err') fresh[k] = r;
    VINYL.results = fresh;
  }).catch(() => { VINYL.results = {}; }).finally(() => { store.touch('ui.vinyl'); });
  if (LS.getItem('bf_discogs') && !VINYL.who) vinylConnect(LS.getItem('bf_discogs'), { quiet: true });
  // Your top songs nudge the albums you play most up the list, if they're cheap to get.
  if (typeof topEnsure === 'function') topEnsure();
}

const vinylSave = () => idb.set('vinyl', { v: 2, results: VINYL.results ?? {} }).catch(() => {});

async function discogsGet(path, params, token) {
  for (let tries = 0; tries < 3; tries++) {
    const r = await fetch('https://api.discogs.com' + path + (params ? '?' + new URLSearchParams(params) : ''),
      { headers: { Authorization: 'Discogs token=' + token } });
    await new Promise(res => setTimeout(res, 1100));
    if (r.status === 429) { await new Promise(res => setTimeout(res, 30000)); continue; }
    if (r.status === 401 || r.status === 403) throw Object.assign(new Error('Discogs didn’t accept the token. Check it in Settings › What’s helping your picks.'), { fatal: true });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error('Discogs answered ' + r.status);
    return r.json();
  }
  throw new Error('Discogs is busy, try again in a minute.');
}

/** Check a token against Discogs and learn whose it is and the currency their account uses.
 *  Saves the token only once Discogs has accepted it. */
async function vinylConnect(token, { quiet = false } = {}) {
  VINYL.who = { busy: true };
  try {
    const H = { headers: { Authorization: 'Discogs token=' + token } };
    const r = await fetch('https://api.discogs.com/oauth/identity', H);
    if (r.status === 401 || r.status === 403) throw new Error('Discogs didn’t accept that token. Copy it again from Settings › Developers.');
    if (!r.ok) throw new Error('Discogs answered ' + r.status + '. Try again in a minute.');
    const me = await r.json();
    let curr = null;
    try {
      const u = await fetch('https://api.discogs.com/users/' + encodeURIComponent(me.username), H);
      if (u.ok) curr = (await u.json()).curr_abbr ?? null;
    } catch {}
    if (!BetterfyScreens.vinyl.CURRENCIES.includes(curr)) curr = BetterfyScreens.vinyl.currencyFor(navigator.language);
    LS.setItem('bf_discogs', token);
    VINYL.who = { user: me.username, curr };
  } catch (e) {
    VINYL.who = { err: e.message };
    if (!quiet) LS.removeItem('bf_discogs');
  }
  store.touch('ui.vinyl');
  return VINYL.who;
}

function vinylDisconnect() { LS.removeItem('bf_discogs'); VINYL.who = null; store.touch('ui.vinyl'); }

async function vinylLookup(a, token) {
  const V = BetterfyScreens.vinyl;
  let s = await discogsGet('/database/search', V.searchParams(a), token);
  let pick = V.pickPressings(s?.results ?? [], a);
  if (!pick.ids.length) {
    s = await discogsGet('/database/search', V.searchParams(a, { loose: true }), token);
    pick = V.pickPressings(s?.results ?? [], a);
  }
  if (!pick.ids.length) return { at: Date.now(), status: 'none' };
  const answers = [];
  for (const id of pick.ids) {
    if (VINYL.stop) break;
    const curr = VINYL.who?.curr ?? BetterfyScreens.vinyl.currencyFor(navigator.language);
    answers.push({ releaseId: id, stats: await discogsGet('/marketplace/stats/' + id, { curr_abbr: curr }, token) });
  }
  const { best, forSale } = V.cheapest(answers);
  const releaseId = best?.releaseId ?? pick.ids[0];
  return { at: Date.now(), status: 'found', masterId: pick.masterId, releaseId, pressing: pick.about?.[releaseId] ?? null,
    price: best ? { value: best.value, currency: best.currency } : null, forSale, year: pick.year ? String(pick.year) : null };
}

/** Check the next `n` albums not yet checked (or, with `again`, the oldest answers first). */
async function vinylCheck(n, { again = false } = {}) {
  const token = LS.getItem('bf_discogs');
  if (!token || VINYL.busy) return;
  if (!VINYL.results) { vinylEnsure(); await VINYL_LOADING; }
  if (!VINYL.who?.curr) await vinylConnect(token, { quiet: true });
  const albums = vinylAlbums(), res = VINYL.results;
  const queue = again
    ? albums.filter(a => res[a.key]).sort((x, y) => res[x.key].at - res[y.key].at).slice(0, n)
    : albums.filter(a => !res[a.key]).slice(0, n);
  Object.assign(VINYL, { busy: true, stop: false, err: null, done: 0, want: queue.length });
  store.touch('ui.vinyl');
  try {
    for (const a of queue) {
      if (VINYL.stop) break;
      VINYL.now = a.album;
      store.touch('ui.vinyl');
      try { res[a.key] = await vinylLookup(a, token); }
      catch (e) { if (e.fatal) throw e; res[a.key] = { at: Date.now(), status: 'err', err: e.message }; }
      VINYL.done++;
      vinylSave();
      store.touch('ui.vinyl');
    }
  } catch (e) { VINYL.err = e.message; }
  finally { VINYL.busy = false; VINYL.now = null; vinylSave(); store.touch('ui.vinyl'); }
}

function vinylStop() { VINYL.stop = true; }
