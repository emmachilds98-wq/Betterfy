// Your Spotify data download: exact plays and minutes, kept on this device.
//
// Spotify's Web API has no play counts and no listening minutes, for songs or
// podcasts. The only exact record is the streaming history in the data
// download anyone can ask for at spotify.com/account/privacy:
//
//   "Account data"                 StreamingHistory_music_N.json
//     (about 5 days, last year)      { endTime: 'YYYY-MM-DD HH:MM', artistName, trackName, msPlayed }
//                                  StreamingHistory_podcast_N.json
//                                    { endTime, podcastName, episodeName, msPlayed }
//   "Extended streaming history"   Streaming_History_Audio_*.json
//     (up to 30 days, all time)      { ts, ms_played, master_metadata_track_name,
//                                      master_metadata_album_artist_name, spotify_track_uri,
//                                      episode_name, episode_show_name, spotify_episode_uri, ... }
//
// It needs a step outside Spotify's app (asking for the download, waiting, then
// picking the files), so per CLAUDE.md it is a bonus: Top songs and Top
// podcasts work without it, and use it when it is there. The files are read in
// the browser; only the few fields below are kept (no IP address, no device),
// and nothing is sent anywhere.
//
// The stored shape, under the IndexedDB key 'streams':
//
//   { v: 1, newest: ms, oldest: ms,
//     rows: [{ at, ms, k: 't'|'e', id, name, by }] }   // oldest first
//       k     't' a song, 'e' a podcast episode
//       id    the Spotify track or episode id when the file has it (extended), else null
//       name  the song or episode title; by: the artist or the show
//
// Pure functions only: web/app/topsongs.js reads the files and stores the result.

export const STREAMS_VERSION = 1;
/** Plays older than this before the newest one are not kept: Top shows a year at most. */
export const STREAMS_KEEP_DAYS = 800;
/** Spotify counts a stream from 30 seconds; so does a "play" here. Minutes count every second. */
export const STREAM_PLAY_MS = 30000;
const DAY = 24 * 60 * 60 * 1000;

export function streamsEmpty() { return { v: STREAMS_VERSION, newest: 0, oldest: 0, rows: [] }; }
export function streamsValid(s) {
  return s && s.v === STREAMS_VERSION && Array.isArray(s.rows) ? s : streamsEmpty();
}

const idOf = uri => (typeof uri === 'string' && /^spotify:(track|episode):/.test(uri)) ? uri.split(':')[2] || null : null;
/** '2024-03-01 12:34' (UTC, from account data) or an ISO time, as ms. */
function timeOf(s) {
  if (typeof s !== 'string' || !s) return NaN;
  return Date.parse(/^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(s) ? s.replace(' ', 'T') + ':00Z' : s);
}

/** One file's rows as kept rows; anything not shaped like streaming history is skipped. */
export function streamRowsOf(json) {
  const out = [];
  for (const r of Array.isArray(json) ? json : []) {
    if (!r || typeof r !== 'object') continue;
    const at = timeOf(r.ts ?? r.endTime), ms = +(r.ms_played ?? r.msPlayed);
    if (!Number.isFinite(at) || !(ms > 0)) continue;
    if (r.master_metadata_track_name || r.trackName) {
      const name = r.master_metadata_track_name ?? r.trackName, by = r.master_metadata_album_artist_name ?? r.artistName ?? '';
      if (name === 'Unknown Track') continue;
      out.push({ at, ms, k: 't', id: idOf(r.spotify_track_uri), name: String(name), by: String(by) });
    } else if (r.episode_show_name || r.podcastName) {
      out.push({ at, ms, k: 'e', id: idOf(r.spotify_episode_uri), name: String(r.episode_name ?? r.episodeName ?? ''),
        by: String(r.episode_show_name ?? r.podcastName) });
    }
  }
  return out;
}

const norm = s => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
// The two downloads overlap on the last year and differ in time precision
// (minutes against seconds), so a play is the same play by minute, kind, title, creator and length.
const rowKey = r => `${Math.floor(r.at / 60000)}|${r.k}|${norm(r.name)}|${norm(r.by)}|${r.ms}`;

/**
 * Add rows to the store. Returns a new store and how many rows were new; the
 * input is not changed. A row from the extended download replaces the same
 * play from account data (it carries the Spotify id).
 */
export function streamsMerge(store, rows, { keepDays = STREAMS_KEEP_DAYS } = {}) {
  const s = streamsValid(store);
  const byKey = new Map(s.rows.map(r => [rowKey(r), r]));
  let added = 0;
  for (const r of rows ?? []) {
    const k = rowKey(r), had = byKey.get(k);
    if (!had) { byKey.set(k, r); added++; } else if (!had.id && r.id) byKey.set(k, r);
  }
  let all = [...byKey.values()].sort((a, b) => a.at - b.at);
  const newest = all.length ? all[all.length - 1].at : 0;
  if (newest) all = all.filter(r => r.at >= newest - keepDays * DAY);
  return { store: { v: STREAMS_VERSION, newest, oldest: all[0]?.at ?? 0, rows: all }, added };
}

/** Rows played at or after `sinceMs` (all with null), optionally only one kind. */
export function streamsSince(store, sinceMs = null, kind = null) {
  const s = streamsValid(store);
  return s.rows.filter(r => (sinceMs == null || r.at >= sinceMs) && (!kind || r.k === kind));
}

/** What the store holds, for a line on screen. */
export function streamsSummary(store) {
  const s = streamsValid(store);
  let songs = 0, episodes = 0;
  for (const r of s.rows) r.k === 't' ? songs++ : episodes++;
  return { songs, episodes, newest: s.newest, oldest: s.oldest };
}

/**
 * The .json files inside a .zip (Spotify sends the download as one), as
 * [{ name, text }]. `inflate(bytes)` turns raw deflate data into bytes (the page
 * passes one built on DecompressionStream('deflate-raw')). Only stored and
 * deflated entries are read; anything else is skipped.
 */
export async function zipJsonFiles(buf, inflate) {
  const u8 = new Uint8Array(buf), dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let eocd = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 22 - 65535); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('Not a zip file');
  let n = dv.getUint16(eocd + 10, true), p = dv.getUint32(eocd + 16, true);
  const out = [], dec = new TextDecoder();
  while (n-- > 0 && p + 46 <= u8.length && dv.getUint32(p, true) === 0x02014b50) {
    const method = dv.getUint16(p + 10, true), size = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true), extraLen = dv.getUint16(p + 30, true), commentLen = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const name = dec.decode(u8.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    if (!/\.json$/i.test(name) || /(^|\/)__MACOSX\//.test(name)) continue;
    if (dv.getUint32(local, true) !== 0x04034b50) continue;
    const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
    const data = u8.subarray(start, start + size);
    const bytes = method === 0 ? data : method === 8 ? await inflate(data) : null;
    if (bytes) out.push({ name, text: dec.decode(bytes) });
  }
  return out;
}
