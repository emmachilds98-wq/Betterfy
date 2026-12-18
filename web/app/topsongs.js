/* ---------- Top songs: the fetch half (screen: web/screens/top.mjs) ----------
 * Your own top tracks from Spotify, three windows, about 100 songs each (two
 * pages of 50: Spotify is known to answer offset 50 unreliably, so the second
 * page starts at 49 and the overlap is dropped). Six calls, cached in IndexedDB
 * for four hours like listening_raw, and only when Top songs is opened.
 *
 * Optional: play counts from Last.fm's user.getTopTracks, for someone who
 * scrobbles and gave a user name on the screen. Nobody else pays anything for it. */
const TOP = { data: null, busy: false, err: null, lfm: null, lfmErr: null, streamsBusy: false, streamsErr: null };
const TOP_TTL = 4 * 60 * 60 * 1000;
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
/** Plays the device's listening diary has recorded (another part of the app), or none.
 *  With `afterMs` (where the Spotify data download ends), only plays after it. */
const topDiary = (days, afterMs = null) => {
  try {
    if (typeof diaryCounts !== 'function') return null;
    const since = Math.max(days ? Date.now() - days * 24 * 60 * 60 * 1000 : 0, afterMs ? afterMs + 1 : 0);
    return diaryCounts(since ? { sinceMs: since } : {});
  } catch { return null; }
};

/* ---------- Top podcasts: the fetch half (screen: web/screens/top.mjs) ----------
 * Spotify has no top shows and recently-played leaves podcasts out, so this
 * reads the shows you follow (and the episodes you saved), then each show's
 * episodes from the last year, keeping only the ones you have heard: an
 * episode's resume_point says how far you got. That needs the
 * user-read-playback-position permission, which sign-ins before it was added
 * do not have; the screen asks for a reconnect then. Only when Podcasts is
 * opened; kept in IndexedDB for six hours. */
const POD = { data: null, busy: false, err: null };
const POD_TTL = 6 * 60 * 60 * 1000;
const POD_SCOPE = 'user-read-playback-position';
const POD_PAGES = 8;            // 400 episodes a show: a daily show for a year and a bit
const POD_DAY = 24 * 60 * 60 * 1000;

/** Whether this sign-in may read listening positions (Spotify lists what it granted with the token). */
function podScope() {
  try { return String(JSON.parse(LS.getItem('bf_tok') || 'null')?.scope ?? '').split(/\s+/).includes(POD_SCOPE); }
  catch { return false; }
}

const podArt = imgs => (imgs ?? []).slice().sort((a, b) => (a.width ?? 0) - (b.width ?? 0)).find(i => (i.width ?? 0) >= 64)?.url ?? imgs?.[0]?.url ?? null;
const podShow = s => ({ id: s.id, name: s.name ?? '', by: s.publisher ?? '', art: podArt(s.images), eps: [] });

async function podFetch() {
  const cached = await idb.get('top_podcasts');
  if (cached && Date.now() - cached.at < POD_TTL && cached.v === 1) return cached.data;
  const T = BetterfyScreens.top, since = Date.now() - 366 * POD_DAY;
  const shows = new Map(), seen = new Set();
  const keep = (show, ep) => {
    if (!ep?.id || seen.has(ep.id)) return;
    const heard = T.heardMs(ep), at = T.releaseMs(ep.release_date);
    if (!(heard > 0) || !(at >= since)) return;
    seen.add(ep.id);
    show.eps.push({ id: ep.id, name: ep.name ?? '', at, dur: +ep.duration_ms || 0, heard });
  };
  for (const it of await paged('/me/shows?limit=50')) if (it?.show?.id) shows.set(it.show.id, podShow(it.show));
  // Saved episodes bring shows you listen to without following them.
  let saved = [];
  try { saved = (await sp('/me/episodes?limit=50'))?.items ?? []; } catch { /* a bonus */ }
  for (const it of saved) {
    const ep = it?.episode, s = ep?.show;
    if (!s?.id) continue;
    if (!shows.has(s.id)) shows.set(s.id, podShow(s));
  }
  const list = [...shows.values()];
  let next = 0;
  const worker = async () => {
    while (next < list.length) {
      const show = list[next++];
      let url = `/shows/${encodeURIComponent(show.id)}/episodes?limit=50`;
      for (let page = 0; url && page < POD_PAGES; page++) {
        let r = null;
        try { r = await sp(url); } catch { break; }        // a show gone from Spotify: skip it
        const items = r?.items ?? [];
        for (const ep of items) keep(show, ep);
        const last = items[items.length - 1];
        if (!r?.next || !last || T.releaseMs(last.release_date) < since) break;
        url = r.next;
      }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  for (const it of saved) { const s = shows.get(it?.episode?.show?.id); if (s) keep(s, it.episode); }
  const data = { shows: list.filter(s => s.eps.length), followed: list.length };
  await idb.set('top_podcasts', { v: 1, at: Date.now(), data });
  return data;
}

function podEnsure(force = false) {
  if (!podScope() || POD.busy || (POD.data && !force) || (POD.err && !force)) return;
  POD.busy = true;
  (async () => {
    try {
      if (force) await idb.del('top_podcasts');
      POD.data = await podFetch(); POD.err = null;
    } catch (e) { POD.err = e?.message || String(e); }
    finally { POD.busy = false; store.touch('ui.top'); }
  })();
}

/* ---------- your Spotify data download (core/measure/streams.mjs) ----------
 * Exact plays and minutes, for songs and podcasts, from the files Spotify sends
 * when you ask for your data. Read here, kept under 'streams', never sent. */
let STREAMS = null, STREAMS_LOADING = null;
function streamsEnsure() {
  if (STREAMS || STREAMS_LOADING) return;
  STREAMS_LOADING = idb.get('streams').then(s => { STREAMS = streamsValid(s); })
    .catch(() => { STREAMS = streamsEmpty(); })
    .finally(() => { STREAMS_LOADING = null; if (STREAMS.rows.length) store.touch('ui.top'); });
}
const streamsInfoNow = () => (STREAMS?.rows.length ? streamsSummary(STREAMS) : null);
const streamsSinceNow = (sinceMs, kind) => (STREAMS?.rows.length ? streamsSince(STREAMS, sinceMs, kind) : []);

/** Raw deflate, as zip files hold it, through the browser's own decompressor. */
async function inflateRaw(bytes) {
  if (typeof DecompressionStream !== 'function') throw new Error('This browser can’t open zip files. Unzip it first and pick the .json files inside.');
  const out = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(out).arrayBuffer());
}

async function streamsImport(files) {
  TOP.streamsBusy = true; TOP.streamsErr = null; store.touch('ui.top');
  try {
    const rows = [];
    for (const f of files) {
      const texts = /\.zip$/i.test(f.name) || f.type === 'application/zip'
        ? (await zipJsonFiles(await f.arrayBuffer(), inflateRaw)).map(x => x.text)
        : [await f.text()];
      for (const t of texts) { try { rows.push(...streamRowsOf(JSON.parse(t))); } catch { /* not JSON: skip */ } }
    }
    if (!rows.length) throw new Error('No listening history in those files. Pick the zip Spotify sent, or the StreamingHistory / Streaming_History .json files in it.');
    if (!STREAMS) STREAMS = streamsValid(await idb.get('streams').catch(() => null));
    const { store: next, added } = streamsMerge(STREAMS, rows);
    STREAMS = next;
    try { await idb.set('streams', next); } catch { /* storage refused: it lives for this visit */ }
    toast(added ? `Added ${added.toLocaleString()} plays from your Spotify data.` : 'Those plays were already added.');
  } catch (e) { TOP.streamsErr = e?.message || String(e); }
  finally { TOP.streamsBusy = false; store.touch('ui.top'); }
}

async function streamsClear() {
  STREAMS = streamsEmpty();
  try { await idb.del('streams'); } catch {}
}
