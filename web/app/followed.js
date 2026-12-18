/* ---------- playlists you follow, as a light taste signal (core/personal/followed.mjs) ----------
 * Once a day at most, after the first paint, reads one page (up to 100 tracks)
 * of up to 25 followed playlists whose version changed, and keeps only the
 * artists. Discover's seeds count them at half the library floor's weight.
 * Read only: nothing here writes to Spotify. A refusal (403/404) for one
 * playlist skips it; anything else stops the read until the next day. */
const FOLLOWED_KEY = 'followed_tracks';
let FOLLOWED = null;

async function followedLoad() {
  if (FOLLOWED) return FOLLOWED;
  try { FOLLOWED = validFollowed(await idb.get(FOLLOWED_KEY)); } catch { FOLLOWED = emptyFollowed(); }
  return FOLLOWED;
}

async function followedRefresh({ force = false } = {}) {
  const st = await followedLoad();
  if (!LIB?.followed || LIB.partial) return 0;
  if (!force && Date.now() - (st.at ?? 0) < FOLLOWED_EVERY) return 0;
  const { read, drop } = followedPlan(LIB.followed, st);
  const lists = { ...st.lists };
  for (const id of drop) delete lists[id];
  let n = 0;
  for (const p of read) {
    try {
      const r = await sp(`/playlists/${encodeURIComponent(p.id)}/items?limit=${FOLLOWED_TRACKS}&fields=${encodeURIComponent('items(item(artists(name)))')}`);
      lists[p.id] = { name: p.name ?? '', snapshot_id: p.snapshot_id ?? null, artists: artistsOf(r?.items) };
      n++;
    } catch (e) {
      if (e?.status === 403 || e?.status === 404) { delete lists[p.id]; continue; }
      break;   // rate limit, network, token: try again tomorrow, keep what was read
    }
  }
  FOLLOWED = { v: FOLLOWED_VERSION, at: Date.now(), lists };
  try { await idb.set(FOLLOWED_KEY, FOLLOWED); } catch { /* kept for this visit */ }
  return n;
}

/** Artist weights from followed playlists (Map, empty until read). */
function followedArtistWeights() { return FOLLOWED ? followedWeights(FOLLOWED) : new Map(); }
function followedInfo() { return followedSummary(FOLLOWED); }

function followedStart() {
  followedLoad().then(() => setTimeout(() => followedRefresh().catch(() => 0), 20000));
}
