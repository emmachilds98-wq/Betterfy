/* ---------- reports (mirrors dupes.mjs / misfile.mjs) ---------- */

/**
 * Betterfy's own "All Songs" playlist is a mirror of the library, not a place
 * anything was filed: by construction it holds a copy of every track you own,
 * liked songs included. Reading it as an ordinary playlist meant that building
 * it once quietly broke three screens at the same time — every liked song
 * counted as filed, so the File queue emptied; every track was suddenly "in
 * more than one playlist", so Cross-filed swelled to the whole library; and
 * any two pressings of the same record landed in it together and were reported
 * as a repeat. It stays a shuffle source and nothing else.
 *
 * Which playlist that is, is remembered by id — syncAllSongsPlaylist() writes
 * it under ALL_SONGS_KEY. Recognised by name alone, renaming the mirror turned
 * it straight back into an ordinary playlist as far as every report was
 * concerned, and re-broke all three screens above.
 */
const ALL_SONGS_KEY = 'bf_allsongs';
const pinnedAllSongs = () => LS.getItem(ALL_SONGS_KEY) || null;
const isMirrorPlaylist = p => !!p && (p.name === ALL_SONGS_NAME || p.id === pinnedAllSongs());

/** A row of tag chips with everything that is not a genre drawn back, so the
 *  tags a suggestion was actually made from are the ones you notice. `thin`
 *  adds a note that this track's evidence is a little Last.fm data, not none
 *  — a real suggestion, just one worth a second look before trusting fully. */
const tagChips = (list, thin) => `<div class="tagrow">${(list ?? []).map(t => {
  const f = tagFacet(t);
  return `<span class="tag${f === 'genre' ? '' : ' f-off'}" title="${f} tag">${esc(t)}</span>`;
}).join('')}${thin ? `<span class="tag" style="opacity:.65" title="Only a little Last.fm data behind this artist — treat the suggestion as a guess, not a verdict.">thin data</span>` : ''}</div>`;

function describe(rows) {
  const isrcs = new Set(rows.map(r => r.isrc).filter(Boolean));
  const durs = rows.map(r => r.duration_ms).filter(x => x != null);
  const spread = durs.length > 1 ? Math.max(...durs) - Math.min(...durs) : 0;
  const types = new Set(rows.map(r => r.albumType).filter(Boolean));
  if (isrcs.size === 1 && rows.every(r => r.isrc))
    return { verdict:'same-recording', why: types.size > 1
      ? `Identical recording, issued on a ${[...types].join(' and a ')}.` : 'Identical recording on two releases.' };
  if (spread > 20000) return { verdict:'different-length', why:`Lengths differ by ${mmss(spread)} — likely an edit versus a longer cut.` };
  if (isrcs.size > 1) return { verdict:'different-recording', why: spread > 3000
    ? `Different recordings, ${mmss(spread)} apart in length.` : 'Different recordings of near-identical length — usually a remaster or re-issue.' };
  return { verdict:'unknown', why:'Same title; no identifier to separate them.' };
}

/** Merge name-groups whose tracks share an ISRC (union-find over the groups). */
function mergeByIsrc(groups) {
  const parent = groups.map((_, i) => i);
  const find = i => parent[i] === i ? i : (parent[i] = find(parent[i]));
  const seen = new Map();
  groups.forEach((rows, i) => { for (const t of rows) if (t.isrc) {
    if (seen.has(t.isrc)) parent[find(i)] = find(seen.get(t.isrc)); else seen.set(t.isrc, i); } });
  const out = new Map();
  groups.forEach((rows, i) => { const r = find(i); if (!out.has(r)) out.set(r, []); out.get(r).push(...rows); });
  return [...out.values()];
}

/** How likely a cross-filed track is a mistake, not a choice: two genre playlists is the
 *  suspicious case, two on another shared axis next, genre plus mood (deliberate) last. */
function crossSuspicion(placements) {
  const by = new Map();
  for (const p of placements) by.set(p.axis, (by.get(p.axis) ?? 0) + 1);
  if ((by.get('genre') ?? 0) >= 2) return 3;
  return [...by.values()].some(n => n >= 2) ? 2 : 1;
}

/**
 * `fileFirst`: only what File needs to draw its first card. Tidy's "wrong place" check
 * (findMisfiled, about 40% of the work on a 5k library) and the keeper ranking of tracks in
 * two playlists are left out, and the result carries `partial: true`. Boot draws from that,
 * then refreshReports() makes the whole answer in the worker.
 */
function buildReports(lib, cfg, tags, { fileFirst = false } = {}) {
  // Same gate classify() applies, recomputed fresh here since tags can change
  // mid-session (a fetch, a correction) without cfg being rebuilt.
  tags = gateTags(tags, tagGate(tags));
  const shape = t => ({ id:t.id, album:t.album, albumType:t.albumType, released:t.released, art:t.art,
                        duration_ms:t.duration_ms, dur:mmss(t.duration_ms), isrc:t.isrc, name:t.name });
  const within = [], where = new Map(), meta = new Map();
  // Which copy of a repeat to keep. "The most popular" stopped meaning
  // anything when Spotify removed `popularity` (February 2026), so: the release
  // you filed in more playlists, then the one added first, then playlist order.
  const plCount = new Map();
  for (const p of lib.playlists) { if (isMirrorPlaylist(p)) continue;
    for (const id of new Set((p.tracks ?? []).map(t => t?.id).filter(Boolean))) plCount.set(id, (plCount.get(id) ?? 0) + 1); }
  const addedAt = t => { const x = Date.parse(t?.added_at); return Number.isFinite(x) ? x : Infinity; };
  for (const p of lib.playlists) {
    if (isMirrorPlaylist(p)) continue;
    const groups = new Map();
    for (const t of p.tracks) {
      if (!t?.id) continue;
      const k = trackKey(t);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(t);
      meta.set(t.id, t);
      if (!where.has(k)) where.set(k, []);
      where.get(k).push({ playlist:p.name, playlistId:p.id, ...shape(t) });
    }
    // Repeats group by ISRC first, then by name: two groups that share a
    // recording id are the same track filed under two spellings of its title.
    const merged = mergeByIsrc([...groups.values()]);
    for (const rows of merged) {
      if (rows.length < 2) continue;
      const shaped = rows.map(shape);
      const d = describe(shaped);
      const order = rows.map((t, i) => ({ i, n: plCount.get(t.id) ?? 0, at: addedAt(t) }))
        .sort((a, b) => (b.n - a.n) || (a.at - b.at) || (a.i - b.i));
      const keep = shaped[order[0].i];
      within.push({ playlist:p.name, playlistId:p.id, artist:rows[0].artists?.[0]?.name, title:rows[0].name, art:rows[0].art,
        verdict:d.verdict, why:d.why, keep, options:shaped, drop:shaped.filter(r => r.id !== keep.id) });
    }
  }
  const across = [...where.entries()].filter(([,r]) => new Set(r.map(x=>x.playlist)).size > 1).map(([,rows]) => {
    const t = meta.get(rows[0].id);
    const byPl = [...new Map(rows.map(r => [r.playlist, r])).values()];
    return { artist:t.artists?.[0]?.name, title:t.name, id:t.id, art:t.art,
      placements: byPl.map(r => ({ playlist:r.playlist, playlistId:r.playlistId, axis:cfg[r.playlistId]?.axis ?? 'other',
                                   trackId:r.id, dur:r.dur })),
      mixedReleases: new Set(rows.map(r=>r.id)).size > 1,
      mixedRecordings: new Set(rows.map(r=>r.isrc).filter(Boolean)).size > 1 };
  });

  const targets = new Set(Object.entries(cfg).filter(([,v]) => v.target).map(([id]) => id));
  const axisOf = id => cfg[id]?.axis ?? null;
  const { profiles, idf } = buildProfiles(lib, tags, targets, axisOf);
  // Cross-filed, most suspicious first, each with the playlist it fits best as the keeper.
  for (const x of across) {
    x.suspicion = crossSuspicion(x.placements);
    if (fileFirst) { x.keeper = x.placements[0]?.playlistId; continue; }
    const fit = new Map(rank(meta.get(x.id), tags, profiles, idf, { top: 999 }).map(r => [r.id, r.score]));
    const genre = x.placements.filter(p => p.axis === 'genre');
    const pool = x.suspicion === 3 ? genre : x.placements;
    x.keeper = pool.reduce((best, p) => (fit.get(p.playlistId) ?? -1) > (fit.get(best.playlistId) ?? -1) ? p : best, pool[0]).playlistId;
  }
  across.sort((a, b) => (b.suspicion - a.suspicion) || (b.placements.length - a.placements.length));

  // Shared with the Node pipeline (misfile.mjs) via profile.mjs, bundled in
  // verbatim — the two builds cannot silently drift into different answers.
  const misfiled = (fileFirst ? [] : findMisfiled(lib, tags, targets, profiles, idf, axisOf)).map(m => ({
    id: m.track.id, artist: m.track.artists?.[0]?.name, title: m.track.name, art: m.track.art, dur: m.track.duration_ms,
    current: m.playlistName, currentPlaylistId: m.playlistId, currentScore: +m.ownScore.toFixed(3), confidence: m.confidence,
    suggest: m.suggest.map(b => ({ id: b.id, name: b.name, score: +b.score.toFixed(3) })), tags: topTags(m.track, tags, idf),
    // A real suggestion, just built on very little Last.fm data — worth
    // knowing before trusting or dismissing the move.
    thinData: isThinSignal(m.track, tags),
    artists: (m.track.artists ?? []).filter(a => a.id).map(a => ({ id: a.id, name: a.name })) }))
    // A track you said to keep where it is ("Keep here", either Tidy tier) is
    // not offered as wrong there again.
    .filter(m => !keptHere(m.id, m.currentPlaylistId));

  // Liked Songs is the inbox: every liked song waits in File until you file it
  // there, whatever playlists it already sits in (emma, 2026-11-18). It
  // leaves the queue once File records where it went (FB.accepted), not
  // because some playlist happens to hold it. Where it already is, as any
  // release of it (same id, ISRC or trackKey; never the All Songs mirror),
  // rides along on the card as `inPl`, so filing it where it already is adds
  // no second copy.
  const plOf = new Map();
  const keysOf = t => [t.id, t.isrc ? 'i:' + t.isrc : null, t.name ? 'k:' + trackKey(t) : null].filter(Boolean);
  for (const p of lib.playlists) { if (isMirrorPlaylist(p)) continue;
    for (const t of p.tracks ?? []) { if (!t) continue;
      for (const k of keysOf(t)) { let m = plOf.get(k); if (!m) plOf.set(k, m = new Map()); m.set(p.id, p.name); } } }
  const placedIn = t => { const out = new Map();
    for (const k of keysOf(t)) for (const [id, name] of plOf.get(k) ?? []) out.set(id, name);
    return [...out].map(([id, name]) => ({ id, name })); };
  const filedHere = t => !!FB[t.id]?.accepted?.length;
  const unfiled = lib.liked.filter(t => t?.id && !filedHere(t));
  const inPlOf = new Map(unfiled.map(t => [t.id, placedIn(t)]));
  const likedIn = likedBreakdown(lib, unfiled, inPlOf);
  // Rejections by artist, read once for the whole queue (backlogSuggest).
  const rejected = artistRejectMemory(FB, lib);
  // Everything a card's picks and tags are made from is the track's artists
  // (credits, tags, and where that artist is already filed) plus the playlists
  // rejected for this one track, so two songs by the same artists with the
  // same rejections get the same answer. A real backlog is thousands of tracks
  // from a few hundred artists: scored once per artist set, not once per song
  // (measured on 5k liked songs: the dominant cost of this function).
  const byArtists = new Map();
  const history = artistHistoryIndex(lib, targets);
  const scored = t => {
    // An artist with rejections on record is scored per track: rejectFactors
    // leaves out the rejection made on the very track it is scoring.
    const key = (t.artists ?? []).map(a => a.id).join(',') + '|' + (FB[t.id]?.rejected ?? []).join(',')
      + (rejected?.size && rejected.get(t.artists?.[0]?.id) ? '|' + t.id : '');
    let s = byArtists.get(key);
    if (!s) byArtists.set(key, s = { suggest: backlogSuggest(t, lib, cfg, tags, profiles, idf, targets, rejected, history),
                                      tags: topTags(t, tags, idf), thin: isThinSignal(t, tags) });
    return s;
  };
  const backlog = unfiled.map(t => {
    const fb = FB[t.id];
    const s = scored(t);
    return { id:t.id, artist:(t.artists??[]).map(a=>a.name).join(', '), title:t.name,
      album:t.album, released:t.released, added:(t.added_at??'').slice(0,10), dur:t.duration_ms, art:t.art,
      tags: s.tags.slice(),
      thinData: s.thin,
      artists: (t.artists ?? []).filter(a => a.id).map(a => ({ id:a.id, name:a.name })),
      skips: fb?.skips ?? 0,
      inPl: inPlOf.get(t.id) ?? [],
      suggest: s.suggest.map(x => ({ ...x })) };
  })
    // Newest first, but anything already skipped sinks below everything you
    // have not seen yet — so the queue moves on instead of reopening on the
    // same track you passed on last time.
    .sort((a,b) => (a.skips - b.skips) || (b.added??'').localeCompare(a.added??''));

  // Listening x uncertainty, once listening has landed (fileOrderCtx below).
  { const oc = fileOrderCtx(); if (oc) backlog.splice(0, backlog.length, ...orderBacklog(backlog, oc)); }

  // clusters with no home
  const homeless = backlog.filter(b => !b.suggest.length || b.suggest[0].score < 0.30);
  // Indexed rather than searched: unfiled.find() inside a map over the homeless
  // rows is a full scan per row, which on a real backlog of a few thousand
  // liked songs is millions of comparisons for a lookup a Map answers flat.
  const unfiledById = new Map(unfiled.map(t => [t.id, t]));
  const vecs = homeless.map(h => ({ h, v: applyIdf(trackVec(unfiledById.get(h.id) ?? {}, tags), idf) })).filter(x => x.v.size >= 3);
  const clusters = []; const used = new Set();
  for (const seed of vecs) {
    if (used.has(seed.h.id)) continue;
    const members = vecs.filter(x => !used.has(x.h.id) && cosine(seed.v, x.v) > 0.45);
    if (members.length >= 6) {
      members.forEach(m => used.add(m.h.id));
      const tally = new Map();
      for (const m of members) for (const tg of m.h.tags) tally.set(tg, (tally.get(tg)??0)+1);
      clusters.push({ size:members.length, ids:members.map(m=>m.h.id),
        tags:[...tally].sort((a,b)=>b[1]-a[1]).slice(0,6).map(([k])=>k),
        tracks:members.slice(0,8).map(m => `${m.h.artist} — ${m.h.title}`) });
    }
  }
  clusters.sort((a,b) => b.size - a.size);

  // Playlists whose recent additions read differently from what came before —
  // the other shape of "goes against the pattern", at the playlist level
  // rather than one track. Cheap and synchronous, needs no listening data,
  // so it's always current rather than something to fetch separately.
  const drift = findDrift(lib, tags, targets, idf);

  // profiles/idf come out too: Discover ranks tracks that are not in the
  // library at all, and must score them against the same centroids the inbox
  // uses rather than a second, subtly different model.
  return { within, across, misfiled, backlog, clusters, drift, profiles, idf, likedIn, partial: fileFirst };
}

/**
 * The count line on File: how many songs you have liked, how many File has
 * filed, how many are left, and how many of those left already sit in some
 * playlist (with the playlists holding the most of them).
 */
function likedBreakdown(lib, unfiled, inPlOf) {
  const liked = (lib.liked ?? []).filter(t => t?.id).length;
  const tally = new Map();
  let placed = 0;
  for (const t of unfiled) { const pl = inPlOf.get(t.id) ?? []; if (pl.length) placed++;
    for (const p of pl) { const x = tally.get(p.id) ?? { id: p.id, name: p.name, n: 0 }; x.n++; tally.set(p.id, x); } }
  const top = [...tally.values()].sort((a, b) => b.n - a.n || String(a.name).localeCompare(String(b.name)));
  return { liked, total: lib.liked_total ?? null, filed: liked - unfiled.length, toFile: unfiled.length,
           placed, playlists: top.length, top: top.slice(0, 8) };
}

/* ---------- File's queue order (BUILD-5-PLAN §5.2) ----------
 * How much you play it x how little the engine knows it, from the listening
 * fetch every account already has (top artists, top tracks, recently played).
 * Until that has landed the queue keeps its newest-first order; fileOrderKick()
 * asks for it once and re-sorts in place, keeping the card on screen where it is. */
const engineDecisions = new WeakMap();
/** The Engine's calibrated verdict for one liked track, when it has judged it. */
function engineDecisionOf(id) {
  const sh = typeof ENG !== 'undefined' ? ENG.shadow : null;
  if (!sh?.rows) return null;
  let m = engineDecisions.get(sh);
  if (!m) { m = new Map(sh.rows.map(r => [r.id, r.decision])); engineDecisions.set(sh, m); }
  return m.get(id) ?? null;
}
function fileOrderCtx() {
  const L = typeof LISTENING_CACHE !== 'undefined' ? LISTENING_CACHE : null;
  if (!L?.weights) return null;
  return { weights: L.weights, tracks: L.tracks ?? null,
           bandOf: row => DECISION_BAND[engineDecisionOf(row.id)?.kind] ?? null };
}
function fileReorder() {
  const oc = fileOrderCtx();
  if (!oc || !R?.backlog?.length) return false;
  const keep = R.backlog[Math.min(S.inboxAt | 0, R.backlog.length - 1)]?.id;
  R.backlog = orderBacklog(R.backlog, oc);
  S.inboxAt = Math.max(0, R.backlog.findIndex(b => b.id === keep));
  return true;
}
/** Once per library load: fetch listening if it is not here yet, then re-sort and repaint. */
function fileOrderKick() {
  if (!R || R.ordered || typeof getListening !== 'function') return;
  R.ordered = true;
  getListening().then(() => { if (fileReorder()) store.touch('ui.inbox'); }).catch(() => { /* ordered newest-first, as before */ });
}

/** "Keep here" was said for this track in this playlist (recordKeep). */
function keptHere(trackId, playlistId) { return !!FB[trackId]?.kept?.includes(playlistId); }

/**
 * The File queue's picks for one unfiled track: the tag engine's best three,
 * or, when none of them fits well enough to trust, where the artist's other
 * tracks are already filed. buildReports() makes every card's picks with this,
 * and rejecting a pick re-ranks the card through it too, so the slot a
 * rejection frees fills exactly the way the card was first filled — the
 * filing-history fallback and the `via` label included. `tags` are the gated
 * tags buildReports scores with. `rejected` is profile.mjs artistRejectMemory
 * over FB, passed in by buildReports so a queue of thousands reads FB once.
 */
function backlogSuggest(t, lib, cfg, tags, profiles, idf,
                        targets = new Set(Object.entries(cfg).filter(([,v]) => v.target).map(([id]) => id)),
                        rejected = artistRejectMemory(FB, lib), history = null) {
  const fb = FB[t.id];
  // A playlist rejected for this artist's other tracks is lowered here, fading
  // with time and later accepts (profile.mjs rejectFactors, BUILD-5-PLAN §5.1).
  // Null with no such rejection, and then the picks are exactly what they were.
  const down = rejectFactors(t, rejected);
  // Ask for more than three, then drop the playlists already rejected for
  // this track, so a rejection promotes the next real candidate instead of
  // leaving a gap where the rejected one was.
  const ranked = downweightRejected(rank(t, tags, profiles, idf, { top: 8 }), down)
    .filter(b => !fb?.rejected?.includes(b.id))
    .slice(0, 3)
    .map(b => ({ ...b, axis: cfg[b.id]?.axis ?? null, via: 'tags' }));
  // Tag-based fit already found something worth trusting; the artist's own
  // filing history only ever steps in when it hasn't — no fetch, no third
  // party, just where the user already put this artist's other tracks.
  return (ranked.length && ranked[0].score >= 0.30) ? ranked
    : downweightRejected(artistHistory(t, lib, targets, history), down)
        .filter(h => !fb?.rejected?.includes(h.id))
        .map(h => ({ ...h, axis: cfg[h.id]?.axis ?? null, via: 'history' }));
}

/* ---------- reports, off the main thread (page side) ---------- */
/* buildReports is the biggest single piece of work the page does: on a 5k-liked,
 * 60-playlist library it holds the main thread for over a second (scripts/perf.mjs,
 * docs/archive/BUILD-6-PLAN.md D4), at every sync, tag fill and correction. The same
 * function, byte for byte, runs in docs/reports-worker.js (build-web.mjs cuts
 * this file at the marker above) and the page asks it for the answer. The
 * page-side state it reads — rejections, the pinned mirror, the listening weights,
 * the engine's verdicts — travels with each request. With no Worker, or one that
 * fails, the same call runs here, on the main thread, as it always did. */
let REPORTS_WORKER = null, REPORTS_SEQ = 0, REPORTS_APPLY = 0;
const REPORTS_WAIT = new Map();
function reportsWorker() {
  if (REPORTS_WORKER !== null) return REPORTS_WORKER;
  try {
    if (typeof Worker !== 'function') return REPORTS_WORKER = false;
    const w = new Worker('reports-worker.js?v=__BUILD__');
    w.onmessage = e => {
      const wait = REPORTS_WAIT.get(e.data?.id);
      if (!wait) return;
      REPORTS_WAIT.delete(e.data.id);
      e.data.ok ? wait.ok(e.data.result) : wait.bad(new Error(e.data.error));
    };
    w.onerror = ev => {
      ev?.preventDefault?.();
      for (const wait of REPORTS_WAIT.values()) wait.bad(new Error(ev?.message || 'the reports worker stopped'));
      REPORTS_WAIT.clear();
      REPORTS_WORKER = false;
      try { w.terminate(); } catch {}
    };
    return REPORTS_WORKER = w;
  } catch { return REPORTS_WORKER = false; }
}

/** Same answer as buildReports(lib, cfg, tags), worked out off the main thread when it can be. */
async function buildReportsAsync(lib, cfg, tags) {
  const w = reportsWorker();
  if (w) {
    try {
      const L = typeof LISTENING_CACHE !== 'undefined' ? LISTENING_CACHE : null;
      const sh = typeof ENG !== 'undefined' ? ENG.shadow : null;
      return await new Promise((ok, bad) => {
        const id = ++REPORTS_SEQ;
        REPORTS_WAIT.set(id, { ok, bad });
        w.postMessage({ id, lib, cfg, tags, fb: FB, pinned: pinnedAllSongs(), allSongsName: ALL_SONGS_NAME,
          listening: L?.weights ? { weights: L.weights, tracks: L.tracks ?? null } : null,
          shadow: sh?.rows ? { rows: sh.rows.map(r => ({ id: r.id, decision: r.decision })) } : null });
      });
    } catch { /* fall through: build it here */ }
  }
  return buildReports(lib, cfg, tags);
}

/** What the reports are made of, cheaply: if it moved while a build was away, the answer is stale. */
function reportsSignature() {
  let n = 0;
  for (const p of LIB.playlists) n += p.tracks?.length ?? 0;
  let f = 0;
  for (const k in FB) { const x = FB[k]; f += 1 + (x?.skips ?? 0) + (x?.rejected?.length ?? 0) + (x?.kept?.length ?? 0); }
  return `${LIB.liked.length}/${n}/${f}`;
}

/** Rebuild R off the main thread and repaint what watches it. A newer call wins over an older one
 *  still in flight, and an answer made from a library that has since changed is made again once. */
async function refreshReports() {
  const mine = ++REPORTS_APPLY;
  for (let tries = 0; tries < 2; tries++) {
    const lib = LIB, sig = reportsSignature();
    const res = await buildReportsAsync(LIB, CFG, TAGS);
    if (mine !== REPORTS_APPLY || lib !== LIB) return false;
    if (sig !== reportsSignature() && tries === 0) continue;
    R = res; store.set('reports', R);
    return true;
  }
  return false;
}
