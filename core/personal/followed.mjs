// Playlists you follow but don't own, as a light taste signal.
//
// Since December 2026 Spotify lets an app read the items of a playlist the
// listener follows (February 2026 had made that owner-only). Betterfy never
// writes to these, and never files into them: they only tell Discover a little
// more about taste, below what you actually play and what you have filed.
//
// The store, under IndexedDB 'followed_tracks':
//   { v: 1, at: ms of the last read, lists: { [playlistId]: { name, snapshot_id, artists: [name, ...] } } }
// `artists` holds one entry per track (repeats kept), first artist only.

export const FOLLOWED_VERSION = 1;
/** Most followed playlists read, and tracks per playlist (one page). */
export const FOLLOWED_MAX = 25, FOLLOWED_TRACKS = 100;
/** How often the background read runs at most. */
export const FOLLOWED_EVERY = 24 * 60 * 60 * 1000;
/** The strongest a followed-playlist artist weighs: half the library floor's top (1). */
export const FOLLOWED_WEIGHT = 0.5;

export function emptyFollowed() { return { v: FOLLOWED_VERSION, at: 0, lists: {} }; }
export function validFollowed(x) {
  return x && x.v === FOLLOWED_VERSION && x.lists && typeof x.lists === 'object' ? x : emptyFollowed();
}

/**
 * Which followed playlists to read now: the first FOLLOWED_MAX of `index` (the
 * library's `followed` list, Spotify's order), skipping any whose snapshot id
 * matches what is stored. Also returns the stored lists that are no longer
 * followed, to drop.
 */
export function followedPlan(index, stored, { max = FOLLOWED_MAX } = {}) {
  const st = validFollowed(stored);
  const keep = (Array.isArray(index) ? index : []).filter(p => p?.id).slice(0, max);
  const ids = new Set(keep.map(p => p.id));
  return {
    read: keep.filter(p => !p.snapshot_id || st.lists[p.id]?.snapshot_id !== p.snapshot_id),
    drop: Object.keys(st.lists).filter(id => !ids.has(id)),
  };
}

/** Artist names from one playlist-items answer's `items` (first artist of each track). */
export function artistsOf(items) {
  return (Array.isArray(items) ? items : [])
    .map(i => (i?.item ?? i?.track)?.artists?.[0]?.name).filter(Boolean);
}

/**
 * Listening-style weights by artist name: how many followed-playlist tracks each
 * artist has, scaled so the most frequent weighs `weight`. Empty Map when none.
 */
export function followedWeights(stored, { weight = FOLLOWED_WEIGHT } = {}) {
  const n = new Map();
  for (const l of Object.values(validFollowed(stored).lists)) for (const a of l?.artists ?? []) n.set(a, (n.get(a) ?? 0) + 1);
  const most = Math.max(1, ...n.values());
  return new Map([...n].map(([a, c]) => [a, weight * c / most]));
}

/** For Settings: how many followed playlists have been read, and how many tracks. */
export function followedSummary(stored) {
  const lists = Object.values(validFollowed(stored).lists);
  return { lists: lists.length, tracks: lists.reduce((s, l) => s + (l?.artists?.length ?? 0), 0) };
}
