/* ---------- Top songs: the fetch half (screen: web/screens/top.mjs) ----------
 * Your own top tracks from Spotify, three windows, about 100 songs each (two
 * pages of 50: Spotify is known to answer offset 50 unreliably, so the second
 * page starts at 49 and the overlap is dropped). Six calls, cached in IndexedDB
 * for a day like listening_raw (Spotify works these out about once a day), and only when Top songs is opened.
 *
 * Optional: play counts from Last.fm's user.getTopTracks, for someone who
 * scrobbles and gave a user name on the screen. Nobody else pays anything for it. */
const TOP = { data: null, busy: false, err: null, lfm: null, lfmErr: null };
const TOP_TTL = 24 * 60 * 60 * 1000;
const TOP_RANGES = ['short_term', 'medium_term', 'long_term'];

async function topFetch() {
  const cached = await idb.get('top_tracks');
  if (cached && Date.now() - cached.at < TOP_TTL && cached.v === 1) return cached.data;
  const data = {};
  for (const range of TOP_RANGES) {
    const seen = new Set(), out = [];
    for (const offset of [0, 49]) {
      let r = null;
      try { r = await sp(`/me/top/tracks?limit=50&offset=${offset}&time_range=${range}`); }
      catch (e) { if (offset === 0) throw e; }   // the second page is a bonus
      for (const t of r?.items ?? []) if (t?.id && !seen.has(t.id)) { seen.add(t.id); out.push(shapeTrack(t)); }
      if (!r?.next) break;
    }
    data[range] = out;
  }
  await idb.set('top_tracks', { v: 1, at: Date.now(), data });
  return data;
}

/** Start the fetch once (the screen's mount calls this on every paint). */
let TOP_DIARY_ON = false;
function topEnsure(force = false) {
  // The diary stores new plays as they come in: repaint Top songs if it is showing.
  if (!TOP_DIARY_ON) { TOP_DIARY_ON = true; store.on('diary', () => storeRepaint(['top'])); }
  if (TOP.busy || (TOP.data && !force) || (TOP.err && !force)) return;
  TOP.busy = true;
  (async () => {
    try {
      if (force) await idb.del('top_tracks');
      TOP.data = await topFetch(); TOP.err = null;
    } catch (e) { TOP.err = e?.message || String(e); }
    finally { TOP.busy = false; store.touch('ui.top'); }
    // Artist weights for topping a short genre up; and Last.fm if asked for.
    if (typeof getListening === 'function') getListening().then(() => store.touch('ui.top')).catch(() => {});
    if (LS.getItem('bf_lfm_user')) topLfm().then(() => store.touch('ui.top'));
  })();
}

/** Last.fm play counts for all three windows, kept for the page session. */
async function topLfm(force = false) {
  const user = LS.getItem('bf_lfm_user'), key = lfmKey();
  if (!user) { TOP.lfm = null; return; }
  if (TOP.lfm?.user === user && !force) return;
  if (!key) { TOP.lfmErr = 'Play counts need a Last.fm key (Settings › Sources).'; return; }
  const out = { user };
  try {
    for (const p of ['1month', '6month', '12month']) {
      const r = await fetch('https://ws.audioscrobbler.com/2.0/?' + new URLSearchParams({
        method: 'user.gettoptracks', user, period: p, limit: '500', api_key: key, format: 'json' })).then(r => r.json());
      if (r?.error) throw new Error(r.message || 'Last.fm said no');
      out[p] = BetterfyScreens.top.lfmPlays(r?.toptracks?.track ?? []);
    }
    TOP.lfm = out; TOP.lfmErr = null;
  } catch (e) { TOP.lfm = null; TOP.lfmErr = `Last.fm: ${e?.message || e}`; }
}

/** Where your genre playlists put every track and artist; rebuilt only when the library changes. */
let TOP_IDX = null, TOP_IDX_FOR = null;
function topIndex() {
  if (TOP_IDX && TOP_IDX_FOR === LIB && TOP_IDX.cfg === CFG) return TOP_IDX.idx;
  const idx = BetterfyScreens.top.genreIndex({ playlists: LIB?.playlists ?? [], genre: id => CFG?.[id]?.axis === 'genre',
    isMirror: p => typeof isMirrorPlaylist === 'function' && isMirrorPlaylist(p) });
  TOP_IDX = { idx, cfg: CFG }; TOP_IDX_FOR = LIB;
  return idx;
}
/** File's picks for the songs you haven't filed: track id -> [{ name, score }]. */
function topPicks() {
  return new Map((R?.backlog ?? []).map(b => [b.id, (b.suggest ?? []).map(s => ({ name: s.name, score: s.score }))]));
}
const topWeights = () => (typeof LISTENING_CACHE !== 'undefined' ? LISTENING_CACHE?.weights : null) ?? null;
/** Plays the device's listening diary has recorded (another part of the app), or none. */
const topDiary = days => { try { return typeof diaryCounts === 'function' ? diaryCounts({ days }) : null; } catch { return null; } };
