/* ---------- the listening diary: play counts kept on this device ----------
 * Spotify gives only the last 50 plays and no counts, so the page keeps every
 * recently-played batch it reads and adds them up (core/measure/diary.mjs has
 * the shape and the counting). One read on load, then at most every
 * DIARY_EVERY while the tab is in front; Discover's own recently-played read
 * feeds it too, for free. Nothing here is sent anywhere.
 *
 * For other screens: diaryCounts({ days }) is synchronous and returns a Map of
 * track id -> plays (all time with no days), empty until anything is recorded.
 * diaryTop({ days, n }) is the same as a ranked list with names.
 *
 * Once the last 28 days hold more plays than Spotify's own last 50, the diary
 * takes recently-played's place in the listening weights (Discover's seeds,
 * File's order, the tag-gap and similar-artist order): the same total weight,
 * shared out by real play counts (diaryRecentWeights). */
const DIARY_KEY = 'listening_diary';
const DIARY_EVERY = 30 * 60 * 1000;
let DIARY = null, DIARY_READ_AT = 0, DIARY_PENDING = null;

/** Load the stored diary once (later calls return the copy in memory). */
async function diaryLoad() {
  if (DIARY) return DIARY;
  try { DIARY = validDiary(await idb.get(DIARY_KEY)); } catch { DIARY = emptyDiary(); }
  return DIARY;
}

/** Merge one recently-played answer's items in and store it if anything was new. */
async function diaryRecord(items) {
  const { diary, added } = mergePlays(await diaryLoad(), items);
  if (!added) return 0;
  DIARY = diary;
  try { await idb.set(DIARY_KEY, diary); } catch { /* storage refused: counts live for this visit */ }
  store.touch?.('diary');
  return added;
}

/** Read the last 50 plays now, unless a read happened in the last DIARY_EVERY. */
async function diaryRefresh({ force = false } = {}) {
  if (!force && Date.now() - DIARY_READ_AT < DIARY_EVERY) return 0;
  if (DIARY_PENDING) return DIARY_PENDING;
  DIARY_PENDING = (async () => {
    try {
      const r = await sp('/me/player/recently-played?limit=50');
      DIARY_READ_AT = Date.now();
      return await diaryRecord(r?.items ?? []);
    } catch { return 0; } finally { DIARY_PENDING = null; }
  })();
  return DIARY_PENDING;
}

const diarySince = days => (days ? Date.now() - days * DIARY_DAY_MS : null);
function diaryCounts({ days = null, sinceMs = null } = {}) { return DIARY ? playCounts(DIARY, { sinceMs: sinceMs ?? diarySince(days) }) : new Map(); }
function diaryTop({ days = null, n = 20 } = {}) { return DIARY ? topPlayed(DIARY, { sinceMs: diarySince(days), n }) : []; }
function diaryPlaylistCounts({ days = null } = {}) { return DIARY ? playlistCounts(DIARY, { sinceMs: diarySince(days) }) : new Map(); }
/** Listening weights from the last `days` of the diary (diaryRecentWeights), or null while it holds too few plays. */
async function diaryListening({ days = 28 } = {}) {
  try { return diaryRecentWeights(await diaryLoad(), { sinceMs: diarySince(days) }); } catch { return null; }
}
/** Add a Map of weights into another, in place. */
function addWeights(into, from) { for (const [k, x] of from ?? []) into.set(k, (into.get(k) ?? 0) + x); return into; }
function diaryInfo() { return diarySummary(DIARY); }

/** Start: load, read once after the first paint, then again whenever the tab comes back and a read is due. */
function diaryStart() {
  diaryLoad().then(() => setTimeout(() => diaryRefresh().catch(() => 0), 5000));
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') diaryRefresh().catch(() => 0);
  });
  setInterval(() => { if (typeof document === 'undefined' || document.visibilityState === 'visible') diaryRefresh().catch(() => 0); }, DIARY_EVERY);
}
