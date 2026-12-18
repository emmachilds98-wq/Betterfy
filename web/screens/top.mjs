// @bundle screens top 55
/* Top songs: the songs you play most, and your top 20 in each of your genres;
 * and Top podcasts: the 20 shows you listen to most, by minutes.
 *
 * The ranking is your own: Spotify's /me/top/tracks, which orders the songs this
 * account has played most over three windows (about 4 weeks, 6 months and a
 * year). Spotify gives the order but no play counts and no genres, so:
 *
 *   - a song's genre is the genre playlist you filed it in; failing that, where
 *     File would put it (its first pick on a genre playlist); failing that,
 *     where most of that artist's songs are filed. Genre names are your own
 *     genre playlists' names, never a label from outside.
 *   - plays are shown only where a real count exists: your Spotify data
 *     download if you added it (exact; core/measure/streams.mjs), else the
 *     listening diary kept on this device, else Last.fm if you scrobble there
 *     and gave a user name. None is needed; without them the list is the
 *     ranking alone.
 *
 * A genre with fewer than 20 of your top songs is topped up with songs filed in
 * that genre by the artists you play most, marked as such.
 *
 * view() and the helpers below are pure; fetching lives in web/app/topsongs.js. */

export const TOP_N = 20;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Spotify's three windows, with what they are called here and the days the diary is asked for. */
export const WINDOWS = [
  { range: 'short_term', label: '4 weeks', days: 28, lfm: '1month' },
  { range: 'medium_term', label: '6 months', days: 182, lfm: '6month' },
  { range: 'long_term', label: '1 year', days: 365, lfm: '12month' },
];
export const windowOf = range => WINDOWS.find(w => w.range === range) ?? WINDOWS[0];

/** "Song (feat. X) - 2011 Remaster" and "song" are the same song for matching play counts. */
export function normTitle(s) {
  return String(s ?? '').toLowerCase()
    .replace(/\s*[([][^)\]]*(feat\.?|ft\.?|with|remaster|version|edit|mix|mono|stereo)[^)\]]*[)\]]/g, '')
    .replace(/\s+-\s+.*(remaster|version|edit|mono|stereo|live|single).*$/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}
export const normArtist = s => String(s ?? '').toLowerCase().replace(/^the\s+/, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const songKey = (artist, title) => normArtist(artist) + '|' + normTitle(title);
const keysOf = t => [t?.id, t?.isrc ? 'i:' + String(t.isrc).toUpperCase() : null,
  t?.name && t?.artists?.[0]?.name ? 'k:' + songKey(t.artists[0].name, t.name) : null].filter(Boolean);

/**
 * Where every track and artist sits among your genre playlists.
 * `genre(id)` says whether a playlist is a genre playlist (CFG[id].axis === 'genre').
 */
export function genreIndex({ playlists = [], genre = () => false, isMirror = () => false } = {}) {
  const byKey = new Map(), byArtist = new Map(), tracksOf = new Map();
  for (const p of playlists) {
    if (!p || isMirror(p) || !genre(p.id)) continue;
    const list = tracksOf.get(p.name) ?? tracksOf.set(p.name, []).get(p.name);
    for (const t of p.tracks ?? []) {
      if (!t?.id) continue;
      list.push(t);
      for (const k of keysOf(t)) (byKey.get(k) ?? byKey.set(k, new Set()).get(k)).add(p.name);
      for (const a of t.artists ?? []) {
        if (!a?.id) continue;
        const m = byArtist.get(a.id) ?? byArtist.set(a.id, new Map()).get(a.id);
        m.set(p.name, (m.get(p.name) ?? 0) + 1);
      }
    }
  }
  return { byKey, byArtist, tracksOf, names: new Set(tracksOf.keys()) };
}

/**
 * A track's genres, each with how it is known: 'filed' (it is in that genre
 * playlist), 'pick' (File's first pick, from `picks`: track id -> [{ name, score }]),
 * or 'artist' (where most of the artist's songs are filed). Empty when nothing says.
 */
export function genresOf(t, idx, picks = null) {
  const filed = new Set();
  for (const k of keysOf(t)) for (const g of idx.byKey.get(k) ?? []) filed.add(g);
  if (filed.size) return [...filed].map(name => ({ name, how: 'filed' }));
  const pick = picks?.get?.(t.id)?.find(p => idx.names.has(p.name));
  if (pick && !(pick.score < 0.3)) return [{ name: pick.name, how: 'pick' }];
  const tally = new Map();
  for (const a of t.artists ?? []) for (const [g, n] of idx.byArtist.get(a?.id) ?? []) tally.set(g, (tally.get(g) ?? 0) + n);
  const best = [...tally].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
  return best ? [{ name: best[0], how: 'artist' }] : [];
}

/** Your top songs for one window in your order, each with its rank and genres, and the genres with counts. */
export function rankByGenre(top = [], idx, picks = null) {
  const seen = new Set(), rows = [];
  for (const t of top) {
    if (!t?.id || seen.has(t.id)) continue;
    seen.add(t.id);
    rows.push({ t, rank: rows.length + 1, genres: genresOf(t, idx, picks) });
  }
  const count = new Map();
  for (const r of rows) for (const g of r.genres) count.set(g.name, (count.get(g.name) ?? 0) + 1);
  const genres = [...count].map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
  const unsorted = rows.filter(r => !r.genres.length).length;
  return { rows, genres, unsorted };
}

/**
 * The top `n` in one genre: your ranked songs in it first, then, if that is
 * short, songs filed in it by the artists you play most (`weights`: artist
 * name -> weight), each marked `fill: true`. `genre === null` is the whole list.
 */
export function topInGenre(ranked, idx, genre, { n = TOP_N, weights = null } = {}) {
  if (genre == null) return ranked.rows.slice(0, n);
  if (genre === '') return ranked.rows.filter(r => !r.genres.length).slice(0, n);
  const out = ranked.rows.filter(r => r.genres.some(g => g.name === genre)).slice(0, n);
  if (out.length >= n || !weights?.size) return out;
  const have = new Set(out.flatMap(r => keysOf(r.t)));
  const w = t => Math.max(0, ...(t.artists ?? []).map(a => weights.get(a?.name) ?? 0));
  const extra = (idx.tracksOf.get(genre) ?? []).filter(t => w(t) > 0)
    .map((t, i) => ({ t, w: w(t), i })).sort((a, b) => b.w - a.w || a.i - b.i);
  for (const { t } of extra) {
    if (out.length >= n) break;
    const ks = keysOf(t);
    if (ks.some(k => have.has(k))) continue;
    ks.forEach(k => have.add(k));
    out.push({ t, rank: null, genres: [{ name: genre, how: 'filed' }], fill: true });
  }
  return out;
}

/** Last.fm's user.getTopTracks rows as a lookup: artist|title -> plays. */
export function lfmPlays(tracks = []) {
  const m = new Map();
  for (const x of tracks) {
    const artist = x?.artist?.name ?? x?.artist?.['#text'], plays = +x?.playcount;
    if (!artist || !x?.name || !Number.isFinite(plays)) continue;
    const k = songKey(artist, x.name);
    m.set(k, Math.max(m.get(k) ?? 0, plays));
  }
  return m;
}

/**
 * Your Spotify data download's song rows (core/measure/streams.mjs) as a
 * lookup: track id, and 'k:' + artist|title, -> { n: plays, ms }. A play is 30
 * seconds or more, as Spotify counts one; minutes count every second played.
 */
export function exportSongPlays(rows = []) {
  const m = new Map();
  const add = (k, ms) => { const x = m.get(k) ?? m.set(k, { n: 0, ms: 0 }).get(k); x.ms += ms; if (ms >= PLAY_MS) x.n++; };
  for (const r of rows) {
    if (r?.k !== 't' || !(r.ms > 0)) continue;
    if (r.id) add(r.id, r.ms);
    if (r.by && r.name) add('k:' + songKey(r.by, r.name), r.ms);
  }
  return m;
}
const PLAY_MS = 30000;

/**
 * Plays for one track, from the best source there is, else null:
 *   export  your Spotify data download (exact), plus any plays the diary kept
 *           since the download ends (`diary` is then only those later plays)
 *   diary   plays the device's listening diary recorded (track id -> plays);
 *           when it has counted for only part of the window, `scale` (window
 *           days over days counted) projects it to the whole window, marked est
 *   lastfm  Last.fm scrobbles, for someone who added a user name
 */
export function playsOf(t, { exp = null, diary = null, lfm = null, scale = 1 } = {}) {
  const d = diary?.get?.(t?.id) ?? 0;
  if (exp?.size) {
    let hit = exp.get(t?.id);
    if (!hit) for (const a of t?.artists ?? []) if ((hit = exp.get('k:' + songKey(a?.name, t?.name)))) break;
    if (hit && hit.n + d > 0) return { n: hit.n + d, ms: hit.ms, from: 'export' };
  }
  if (d > 0) return scale > 1 ? { n: Math.round(d * scale), counted: d, est: true, from: 'diary' } : { n: d, from: 'diary' };
  if (lfm?.size) for (const a of t?.artists ?? []) {
    const n = lfm.get(songKey(a?.name, t?.name));
    if (n > 0) return { n, from: 'lastfm' };
  }
  return null;
}

/**
 * How far to scale the diary's counts up to a window of `days`: 1 once it has
 * counted the whole window, window over days counted from a week on, and 1
 * (counts as they are, "since" a date) in its first week.
 */
export function diaryScale(sinceMs, days, now) {
  if (!sinceMs || !(now > sinceMs)) return 1;
  const have = (now - sinceMs) / DAY_MS;
  return have >= days || have < 7 ? 1 : days / have;
}

/** "42 min", "9 h 40 min", "312 h". */
export function fmtMinutes(ms) {
  const min = Math.round((ms ?? 0) / 60000);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60), m = min % 60;
  return h >= 100 || !m ? `${h} h` : `${h} h ${m} min`;
}

/* ---------- Top podcasts ----------
 * Spotify has no top shows and leaves podcasts out of recently-played. What it
 * gives every account is each episode's resume point (how far you got; the
 * user-read-playback-position permission). The page reads those about once a
 * day and core/measure/podlog.mjs turns the changes into minutes by the day
 * you listened; before the first read, the first read's positions stand in for
 * episodes released in the window. Your Spotify data download, when you add
 * it, replaces this with exact minutes. */
export const POD_N = 20;

/** An episode's release_date ('2026', '2026-03' or '2026-03-01') as ms, or NaN. */
export function releaseMs(date) {
  const m = /^(\d{4})(?:-(\d\d))?(?:-(\d\d))?$/.exec(String(date ?? ''));
  return m ? Date.UTC(+m[1], (+m[2] || 1) - 1, +m[3] || 1) : NaN;
}

/** How much of an episode you have heard, in ms, from its resume_point (0 without one). */
export function heardMs(ep) {
  const rp = ep?.resume_point, dur = +ep?.duration_ms || 0;
  if (!rp) return 0;
  if (rp.fully_played) return dur;
  return Math.max(0, Math.min(+rp.resume_position_ms || 0, dur || Infinity));
}

const normShow = s => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/**
 * Shows ranked by exact minutes from your Spotify data download's episode
 * rows (already cut to the window). Cover and link come from `shows` (the ones
 * you follow) when the name matches. Returns the same shape as podlogRank (core/measure/podlog.mjs),
 * with `plays` (episodes played 30 seconds or more).
 */
export function rankPodcastsFromStreams(rows = [], shows = [], { n = POD_N } = {}) {
  const known = new Map((shows ?? []).map(s => [normShow(s.name), s]));
  const by = new Map();
  for (const r of rows) {
    if (r?.k !== 'e' || !(r.ms > 0) || !r.by) continue;
    const k = normShow(r.by);
    const x = by.get(k) ?? by.set(k, { name: r.by, ms: 0, eps: new Set(), plays: 0 }).get(k);
    x.ms += r.ms; x.eps.add(r.id || r.name); if (r.ms >= PLAY_MS) x.plays++;
  }
  return [...by].map(([k, x]) => ({ show: known.get(k) ?? { id: null, name: x.name, by: '', art: null }, ms: x.ms, eps: x.eps.size, plays: x.plays }))
    .sort((a, b) => b.ms - a.ms || a.show.name.localeCompare(b.show.name)).slice(0, n);
}

const artistLine = t => (t?.artists ?? []).map(a => a?.name).filter(Boolean).join(', ');
const PLAYS_FROM = { export: 'from your Spotify data download, plus plays recorded on this device since', diary: 'plays recorded on this device', lastfm: 'plays scrobbled to Last.fm' };
const HOW = { pick: 'genre guessed from where File would put it', artist: 'genre guessed from where this artist is filed' };

function rowHTML(r, i, c, counts) {
  const { esc, thumbHTML } = c;
  const t = r.t, p = playsOf(t, counts);
  const g = r.genres[0];
  const meta = [artistLine(t),
    r.fill ? 'more from an artist you play' : null,
    !c.S.topGenre && g ? g.name + (g.how === 'filed' ? '' : ' (guess)') : null].filter(Boolean);
  const thumb = thumbHTML ? thumbHTML({ id: t.id, title: t.name, art: t.art }) : '';
  return `<div class="row tp-row${r.fill ? ' tp-fill' : ''}" data-flip data-key="${esc('tp:' + t.id)}">
    <span class="tp-n mono">${r.fill ? '+' : i + 1}</span>${thumb}
    <div class="main"><div class="ttl">${esc(t.name ?? '')}</div>
      <div class="sub"${g && g.how !== 'filed' && !c.S.topGenre ? ` title="${esc(HOW[g.how])}"` : ''}>${esc(meta.join(' · '))}</div></div>
    ${p ? `<span class="tp-plays mono" title="${esc(p.est ? `${p.counted} counted on this device since ${counts.sinceLabel}, projected to ${counts.label}` : PLAYS_FROM[p.from])}">${p.est ? 'about ' : ''}${p.n.toLocaleString()} play${p.n === 1 ? '' : 's'}${p.ms ? ` · ${fmtMinutes(p.ms)}` : ''}</span>` : ''}
    <div class="acts"><button class="b sm" data-act="topplay" data-id="${esc(t.id)}" aria-label="Play ${esc(t.name ?? '')}">▶</button>
      <a class="b sm" href="https://open.spotify.com/track/${encodeURIComponent(t.id)}" target="_blank" rel="noopener">Spotify</a></div></div>`;
}

function podRowHTML(r, i, c) {
  const { esc, thumbHTML } = c;
  const s = r.show;
  const thumb = thumbHTML ? thumbHTML({ id: s.id ?? s.name, title: s.name, art: s.art }) : '';
  const eps = `${r.eps} episode${r.eps === 1 ? '' : 's'}`;
  const meta = [s.by, eps].filter(Boolean).join(' · ');
  return `<div class="row tp-row" data-flip data-key="${esc('tpp:' + (s.id ?? s.name))}">
    <span class="tp-n mono">${i + 1}</span>${thumb}
    <div class="main"><div class="ttl">${esc(s.name ?? '')}</div><div class="sub">${esc(meta)}</div></div>
    <span class="tp-plays mono">${fmtMinutes(r.ms)}</span>
    <div class="acts">${s.id ? `<a class="b sm" href="https://open.spotify.com/show/${encodeURIComponent(s.id)}" target="_blank" rel="noopener">Spotify</a>` : ''}</div></div>`;
}

/** The Spotify data download: how to get it, the file picker, and what is held. */
function streamsHTML(c) {
  const { esc } = c;
  const sum = c.streamsInfo?.() ?? null, has = sum && (sum.songs || sum.episodes);
  const day = ms => new Date(ms).toLocaleDateString(c.lang ?? undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  const held = has ? `<p class="hint">Holding ${sum.songs.toLocaleString()} song and ${sum.episodes.toLocaleString()} podcast plays, ${esc(day(sum.oldest))} to ${esc(day(sum.newest))}. Plays after that come from this device.</p>` : '';
  const busy = c.TOP.streamsBusy ? '<p class="hint">Reading your files…</p>' : '';
  const err = c.TOP.streamsErr ? `<p class="hint">${esc(c.TOP.streamsErr)}</p>` : '';
  return `<details class="tp-lfm tp-streams"><summary>Exact plays and minutes from your Spotify data${has ? ' · added' : ''}</summary>
      <p class="hint">Spotify only gives exact numbers in the data download it sends you. Ask for it at <a href="https://www.spotify.com/account/privacy/" target="_blank" rel="noopener">spotify.com/account/privacy</a>: "Account data" takes about 5 days and covers the last year; "Extended streaming history" takes up to 30 days and covers everything. When the email comes, pick the zip file here (or the .json files in it).</p>
      <p class="hint">The files are read on this device. Only song, show and episode names, times and lengths are kept, and nothing is sent anywhere.</p>
      <div class="rowbtns"><label class="b sm p tp-file">Pick files<input id="topStreamsFile" type="file" accept=".zip,.json,application/zip,application/json" multiple hidden></label>${has ? '<button class="b sm" data-act="topstreamsoff">Remove</button>' : ''}</div>
      ${busy}${err}${held}</details>`;
}

const kindOf = S => (S.topKind === 'podcasts' ? 'podcasts' : 'songs');
/** Podcasts open on a year (minutes "for the year"); songs on 4 weeks, as before. */
const rangeOf = S => S.topRange ?? (kindOf(S) === 'podcasts' ? 'long_term' : 'short_term');

function headHTML(c, kind, range) {
  const { esc } = c;
  const ib = c.infoBtn ?? (() => '');
  const kinds = `<div class="seg tp-kind" role="group" aria-label="Songs or podcasts">${[['songs', 'Songs'], ['podcasts', 'Podcasts']].map(([k, l]) =>
    `<button data-act="topkind" data-kind="${k}" aria-pressed="${k === kind}">${l}</button>`).join('')}</div>`;
  const seg = `<div class="seg tp-win" role="group" aria-label="Time window">${WINDOWS.map(w =>
    `<button data-act="toprange" data-range="${w.range}" aria-pressed="${w.range === range}">${w.label}</button>`).join('')}</div>`;
  const info = kind === 'songs'
    ? ib('top', 'Top songs', `<p>Your own ranking: the songs this account has played most, from Spotify, over about 4 weeks, 6 months or a year. Spotify gives the order but not the number of plays, and it gives up to about 100 songs per window.</p>
    <p>A song's genre is the genre playlist you filed it in. A song you haven't filed gets a guess, from where File would put it or where that artist's songs are filed, marked "(guess)".</p>
    <p>A genre with fewer than 20 of your top songs is topped up with songs filed in it by the artists you play most, marked +.</p>
    <p>Play counts come from your Spotify data download if you add it below (exact), else from the plays this device has recorded since you started using Betterfy, else from Last.fm if you scrobble there.</p>`)
    : ib('toppod', 'Top podcasts', `<p>Spotify has no podcast ranking and leaves podcasts out of recently played. What it does share is how far you got in each episode of the shows you follow.</p>
    <p>Betterfy reads that about once a day, and what changed since the last read is what you listened to in between, counted on those days. Before the first read, it counts how far you got in episodes released in the window, so a replay counts once there. Shows you don't follow (or save an episode of) aren't seen.</p>
    <p>Add your Spotify data download below for exact minutes, counted by the day you listened.</p>`);
  const h1 = kind === 'songs' ? 'Top songs' : 'Top podcasts';
  const lede = kind === 'songs' ? `The songs you play most, then your top ${TOP_N} in any genre.` : `The ${POD_N} shows you listen to most, by minutes.`;
  return `<h1>${h1}</h1><p class="lede">${lede}${info}</p>${kinds}${seg}`;
}

export function view(c) {
  const kind = kindOf(c.S), range = rangeOf(c.S);
  const head = headHTML(c, kind, range);
  return kind === 'podcasts' ? podView(c, head, windowOf(range)) : songView(c, head, windowOf(range), range);
}

function podView(c, head, win) {
  const { POD, esc, emptyState } = c;
  const now = (c.now ?? Date.now)(), since = now - win.days * DAY_MS;
  const day = ms => new Date(ms).toLocaleDateString(c.lang ?? undefined, { day: 'numeric', month: 'short' });
  const exp = c.streamsSince?.(since, 'e') ?? [];
  let list = [], src = '';
  if (exp.length) {
    list = rankPodcastsFromStreams(exp, (c.podRank?.(0) ?? []).map(r => r.show));
    src = `Exact minutes from your Spotify data, by the day you listened, over ${esc(win.label)}.`;
  } else if (!c.podScope?.()) {
    return head + emptyState('Let Betterfy see your podcast progress',
      'Spotify shares how far you got in each episode only with one more permission, which Betterfy didn’t ask for before. Reconnect Spotify once to allow it.',
      { acts: '<button class="b sm p" data-act="topreauth">Reconnect Spotify</button>' }) + streamsHTML(c);
  } else if (POD?.err && !POD.log?.first) {
    return head + emptyState('Couldn’t read your podcasts', esc(POD.err), { acts: '<button class="b sm p" data-act="toppodretry">Try again</button>' }) + streamsHTML(c);
  } else if (!POD?.log?.first) {
    return head + emptyState('Reading your podcasts…', 'Asking Spotify how far you got in the episodes of the shows you follow, over the last year.', { compact: true });
  } else {
    list = c.podRank(since);
    const first = POD.log.first;
    src = first <= since
      ? `Counted by the day you listened, from how far you got in each episode (Betterfy checks about once a day).`
      : `Counted by the day you listened since ${esc(day(first))}. Before that, from how far you got in episodes released in the window, so a replay counts once.`;
  }
  if (!list.length) return head + emptyState('No podcast listening found',
    `Nothing heard over ${esc(win.label)}${exp.length ? '' : ' in the shows you follow'}. Follow the shows you listen to in Spotify, or add your Spotify data below.`) + streamsHTML(c);
  const total = list.reduce((n, r) => n + r.ms, 0);
  return `${head}
    <div class="tp-head"><div><h2>Your top ${list.length} podcast${list.length === 1 ? '' : 's'}</h2>
      <p class="hint">${fmtMinutes(total)} over ${esc(win.label)}</p></div></div>
    <div class="rows tp-list">${list.map((r, i) => podRowHTML(r, i, c)).join('')}</div>
    <p class="hint tp-src">${src}</p>
    ${streamsHTML(c)}`;
}

function songView(c, head, win, range) {
  const { S, TOP, esc, emptyState, LS } = c;
  if (TOP.err && !TOP.data) return head + emptyState('Couldn’t read your top songs', esc(TOP.err), { acts: '<button class="b sm p" data-act="topretry">Try again</button>' });
  if (!TOP.data) return head + emptyState('Reading your top songs…', 'Asking Spotify what you play most.', { compact: true });
  const top = TOP.data[range] ?? [];
  if (!top.length) return head + emptyState('No top songs yet', `Spotify has no ranking for this account over ${esc(win.label)} yet. Play some music and look again in a day or two.`);
  const idx = c.topIndex(), ranked = rankByGenre(top, idx, c.topPicks());
  const genre = S.topGenre ?? null;
  const known = genre == null || genre === '' || ranked.genres.some(g => g.name === genre) || idx.names.has(genre);
  const pick = known ? genre : null;
  const weights = c.topWeights();
  const list = topInGenre(ranked, idx, pick, { weights });
  const now = (c.now ?? Date.now)(), since = now - win.days * DAY_MS;
  const rows = c.streamsSince?.(since, 't') ?? [];
  const exp = rows.length ? exportSongPlays(rows) : null;
  const newest = exp ? c.streamsInfo?.()?.newest ?? null : null;
  const cover = exp ? null : c.diaryCover?.() ?? null;
  const counts = { exp, diary: c.diaryCounts(win.days, newest), lfm: exp ? null : TOP.lfm?.[win.lfm] ?? null,
    scale: cover ? diaryScale(cover.since, win.days, now) : 1, label: win.label,
    sinceLabel: cover?.since ? new Date(cover.since).toLocaleDateString(c.lang ?? undefined, { day: 'numeric', month: 'short' }) : '' };
  const chip = (name, n, val) => `<button data-act="topgenre"${val == null ? ' data-all="1"' : ` data-genre="${esc(val)}"`} aria-pressed="${pick === val}">${esc(name)} <span class="n">${n}</span></button>`;
  const chips = `<div class="seg tp-genres" role="group" aria-label="Genre">${chip('All', ranked.rows.length, null)}${
    ranked.genres.map(g => chip(g.name, g.n, g.name)).join('')}${ranked.unsorted ? chip('Not sorted', ranked.unsorted, '') : ''}</div>`;
  const noGenres = !idx.names.size
    ? `<p class="hint">You have no genre playlists yet, so songs can’t be grouped. Mark playlists as genre in Library.</p>` : '';
  const filled = list.filter(r => r.fill).length;
  const title = pick == null ? `Your top ${Math.min(TOP_N, list.length)}` : pick === '' ? 'Not sorted into a genre' : `Top ${list.length} in ${esc(pick)}`;
  const sub = [`${ranked.rows.length} songs ranked over ${esc(win.label)}`,
    filled ? `${filled} more from artists you play` : null].filter(Boolean).join(' · ');
  const make = pick && list.length >= 2
    ? `<button class="b sm p" data-act="topmake" data-genre="${esc(pick)}">Make a playlist</button>` : '';
  const anyPlays = list.some(r => playsOf(r.t, counts));
  const playsHint = !anyPlays
    ? `<p class="hint tp-src">No play counts yet. Betterfy counts your plays from Spotify each time it’s open (Spotify keeps only your last 50), so open it at least every few hours of listening. For exact counts, add your Spotify data below.</p>`
    : counts.scale > 1 ? `<p class="hint tp-src">Plays counted on this device since ${esc(counts.sinceLabel)}, projected to ${esc(win.label)} (“about”). They get exact once it has counted the whole window.</p>`
    : cover?.since && cover.since > since ? `<p class="hint tp-src">Plays counted on this device since ${esc(counts.sinceLabel)}.</p>` : '';
  const user = LS.getItem('bf_lfm_user') || '';
  const lfmLine = exp ? '' : `<details class="tp-lfm"><summary>Play counts from Last.fm${user ? ` · ${esc(user)}` : ''}</summary>
      <p class="hint">If you scrobble to Last.fm, its play counts show next to each song. Only your user name is sent, to Last.fm.</p>
      <div class="rowbtns"><input id="topLfmUser" aria-label="Last.fm user name" placeholder="Last.fm user name" value="${esc(user)}" autocomplete="off" spellcheck="false">
        <button class="b sm" data-act="toplfm">${user ? 'Update' : 'Add'}</button>${user ? '<button class="b sm" data-act="toplfmoff">Remove</button>' : ''}</div>
      ${TOP.lfmErr ? `<p class="hint">${esc(TOP.lfmErr)}</p>` : ''}</details>`;
  return `${head}${chips}${noGenres}
    <div class="tp-head"><div><h2>${title}</h2><p class="hint">${sub}</p></div>${make}</div>
    <div class="rows tp-list">${list.map((r, i) => rowHTML(r, i, c, counts)).join('')
      || emptyState('Nothing here yet', 'None of your top songs are in this genre.', { compact: true })}</div>
    ${playsHint}${streamsHTML(c)}${lfmLine}`;
}

export function mount(c) {
  if (kindOf(c.S) === 'podcasts') c.podEnsure?.(); else c.topEnsure?.();
  c.streamsEnsure?.();
  const f = c.$?.('#topStreamsFile');
  if (f && !f.dataset.wired) {
    f.dataset.wired = '1';
    f.addEventListener('change', () => { const files = [...(f.files ?? [])]; f.value = ''; if (files.length) c.streamsImport?.(files); });
  }
}

export const actions = {
  topkind(c, el) { c.S.topKind = el.dataset.kind === 'podcasts' ? 'podcasts' : 'songs'; c.render(); },
  toprange(c, el) { c.S.topRange = el.dataset.range; c.render(); },
  toppodretry(c) { c.POD.err = null; c.podEnsure(true); c.render(); },
  async topreauth(c) { try { await c.reconnect(); } catch (e) { c.toast(e?.message || String(e)); } },
  async topstreamsoff(c) { await c.streamsClear?.(); c.render(); },
  topgenre(c, el) { c.S.topGenre = el.dataset.all ? null : (el.dataset.genre ?? null); c.render(); },
  topretry(c) { c.TOP.err = null; c.topEnsure(true); c.render(); },
  async topplay(c, el) { await c.playFrom(el.dataset.id); },
  async topmake(c, el) {
    const genre = el.dataset.genre, range = rangeOf(c.S), win = windowOf(range);
    const idx = c.topIndex();
    const list = topInGenre(rankByGenre(c.TOP.data?.[range] ?? [], idx, c.topPicks()), idx, genre === '' ? '' : genre, { weights: c.topWeights() });
    const ids = list.map(r => r.t.id);
    if (!ids.length) return;
    const name = genre ? `Top ${genre} · ${win.label}` : `Top songs · ${win.label}`;
    el.disabled = true;
    try { await c.gapsCreate(name, ids, 'top songs'); }
    catch (e) { c.toast('Couldn’t make the playlist: ' + e.message); }
    finally { el.disabled = false; }
  },
  async toplfm(c) {
    const v = (c.$('#topLfmUser')?.value ?? '').trim();
    if (!v) return;
    c.LS.setItem('bf_lfm_user', v);
    await c.topLfm(true);
    c.render();
  },
  toplfmoff(c) { c.LS.removeItem('bf_lfm_user'); c.TOP.lfm = null; c.TOP.lfmErr = null; c.render(); },
};
