/* ---------- On vinyl: the fetch half (screen: web/screens/vinyl.mjs) ----------
 * Your albums come from LIB (liked songs and playlists), nothing new from Spotify.
 * Prices come from Discogs: one search per album for its vinyl pressings, then
 * /marketplace/stats for up to three of them. Everyone goes through Betterfy's price
 * proxy (worker/discogs-prices/ on Netlify, which holds the Discogs app key server-side and
 * caches answers for all listeners); a personal token from Settings, if you added
 * one, goes straight to Discogs instead. Discogs allows 60 requests a minute, so
 * calls that reach it are spaced ~1.1 s apart (as sync-tags.js does) and a check runs
 * a batch at a time, only when you tap. Answers are kept in IndexedDB ('vinyl') for
 * three days. */
const DISCOGS_PROXY = 'https://betterfy-discogs.netlify.app';
const VINYL = { results: null, busy: false, stop: false, err: null, now: null, done: 0, want: 0 };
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
    for (const [k, r] of Object.entries(c?.v === 1 ? c.results ?? {} : {}))
      if (r && now - (r.at ?? 0) < BetterfyScreens.vinyl.FRESH_MS && r.status !== 'err') fresh[k] = r;
    VINYL.results = fresh;
  }).catch(() => { VINYL.results = {}; }).finally(() => { store.touch('ui.vinyl'); });
  // Your top songs nudge the albums you play most up the list, if they're cheap to get.
  if (typeof topEnsure === 'function') topEnsure();
}

const vinylSave = () => idb.set('vinyl', { v: 1, results: VINYL.results ?? {} }).catch(() => {});

/** One Discogs call, straight with your token or through the proxy without one. */
function discogsURL(path, params, token) {
  if (token) return 'https://api.discogs.com' + path + (params ? '?' + new URLSearchParams(params) : '');
  if (path === '/database/search') {
    const { q, artist, release_title } = params ?? {};
    return DISCOGS_PROXY + '/search?' + new URLSearchParams(q ? { q } : { artist, release_title });
  }
  const id = path.match(/^\/marketplace\/stats\/(\d+)$/)?.[1];
  return DISCOGS_PROXY + '/stats/' + id + '?curr=' + BetterfyScreens.vinyl.currencyFor(navigator.language);
}

async function discogsGet(path, params, token) {
  for (let tries = 0; tries < 3; tries++) {
    const r = await fetch(discogsURL(path, params, token), token ? { headers: { Authorization: 'Discogs token=' + token } } : undefined);
    // Answers the proxy already had cost Discogs nothing, so only real calls wait out the rate limit.
    if (r.headers.get('X-Cache') !== 'hit') await new Promise(res => setTimeout(res, 1100));
    if (r.status === 429) { await new Promise(res => setTimeout(res, 1000 * (Number(r.headers.get('Retry-After')) || 30))); continue; }
    if (token && (r.status === 401 || r.status === 403)) throw Object.assign(new Error('Discogs didn’t accept the token. Check it in Settings › What’s helping your picks.'), { fatal: true });
    if (!token && (r.status === 403 || r.status === 503)) throw Object.assign(new Error('Vinyl prices aren’t available right now. The buttons still search Discogs and eBay.'), { fatal: true });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error('Discogs answered ' + r.status);
    return r.json();
  }
  throw new Error('Discogs is busy, try again in a minute.');
}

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
    answers.push({ releaseId: id, stats: await discogsGet('/marketplace/stats/' + id, null, token) });
  }
  const { best, forSale } = V.cheapest(answers);
  return { at: Date.now(), status: 'found', masterId: pick.masterId, releaseId: best?.releaseId ?? pick.ids[0],
    price: best ? { value: best.value, currency: best.currency } : null, forSale, year: pick.year ? String(pick.year) : null };
}

/** Check the next `n` albums not yet checked (or, with `again`, the oldest answers first). */
async function vinylCheck(n, { again = false } = {}) {
  const token = LS.getItem('bf_discogs') || null;
  if (VINYL.busy) return;
  if (!VINYL.results) { vinylEnsure(); await VINYL_LOADING; }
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
