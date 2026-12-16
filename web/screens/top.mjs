// @bundle screens top 55
/* Top songs: the songs you play most, and your top 20 in each of your genres.
 *
 * The ranking is your own: Spotify's /me/top/tracks, which orders the songs this
 * account has played most over three windows (about 4 weeks, 6 months and a
 * year). Spotify gives the order but no play counts and no genres, so:
 *
 *   - a song's genre is the genre playlist you filed it in; failing that, where
 *     File would put it (its first pick on a genre playlist); failing that,
 *     where most of that artist's songs are filed. Genre names are your own
 *     genre playlists' names, never a label from outside.
 *   - plays are shown only where a real count exists: the listening diary kept
 *     on this device, else Last.fm if you scrobble there and gave a user name.
 *     Neither is needed; without them the list is the ranking alone.
 *
 * A genre with fewer than 20 of your top songs is topped up with songs filed in
 * that genre by the artists you play most, marked as such.
 *
 * view() and the helpers below are pure; fetching lives in web/app/topsongs.js. */

export const TOP_N = 20;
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

/** Plays for one track: the device's diary (track id -> plays) first, then Last.fm, else null. */
export function playsOf(t, { diary = null, lfm = null } = {}) {
  const d = diary?.get?.(t?.id);
  if (d > 0) return { n: d, from: 'diary' };
  if (lfm?.size) for (const a of t?.artists ?? []) {
    const n = lfm.get(songKey(a?.name, t?.name));
    if (n > 0) return { n, from: 'lastfm' };
  }
  return null;
}

const artistLine = t => (t?.artists ?? []).map(a => a?.name).filter(Boolean).join(', ');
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
    ${p ? `<span class="tp-plays mono" title="${p.from === 'diary' ? 'plays recorded on this device' : 'plays scrobbled to Last.fm'}">${p.n.toLocaleString()} play${p.n === 1 ? '' : 's'}</span>` : ''}
    <div class="acts"><button class="b sm" data-act="topplay" data-id="${esc(t.id)}" aria-label="Play ${esc(t.name ?? '')}">▶</button>
      <a class="b sm" href="https://open.spotify.com/track/${encodeURIComponent(t.id)}" target="_blank" rel="noopener">Spotify</a></div></div>`;
}

export function view(c) {
  const { S, TOP, esc, emptyState, LS } = c;
  const ib = c.infoBtn ?? (() => '');
  const range = S.topRange ?? 'short_term', win = windowOf(range);
  const seg = `<div class="seg tp-win" role="group" aria-label="Time window">${WINDOWS.map(w =>
    `<button data-act="toprange" data-range="${w.range}" aria-pressed="${w.range === range}">${w.label}</button>`).join('')}</div>`;
  const info = ib('top', 'Top songs', `<p>Your own ranking: the songs this account has played most, from Spotify, over about 4 weeks, 6 months or a year. Spotify gives the order but not the number of plays, and it gives up to about 100 songs per window.</p>
    <p>A song's genre is the genre playlist you filed it in. A song you haven't filed gets a guess, from where File would put it or where that artist's songs are filed, marked "(guess)".</p>
    <p>A genre with fewer than 20 of your top songs is topped up with songs filed in it by the artists you play most, marked +.</p>
    <p>Play counts show when this device has recorded your plays, or when you add your Last.fm user name below and scrobble there.</p>`);
  const head = `<h1>Top songs</h1><p class="lede">The songs you play most, then your top ${TOP_N} in any genre.${info}</p>${seg}`;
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
  const counts = { diary: c.diaryCounts(win.days), lfm: TOP.lfm?.[win.lfm] ?? null };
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
  const user = LS.getItem('bf_lfm_user') || '';
  const lfmLine = `<details class="tp-lfm"><summary>Play counts from Last.fm${user ? ` · ${esc(user)}` : ''}</summary>
      <p class="hint">If you scrobble to Last.fm, its play counts show next to each song. Only your user name is sent, to Last.fm.</p>
      <div class="rowbtns"><input id="topLfmUser" aria-label="Last.fm user name" placeholder="Last.fm user name" value="${esc(user)}" autocomplete="off" spellcheck="false">
        <button class="b sm" data-act="toplfm">${user ? 'Update' : 'Add'}</button>${user ? '<button class="b sm" data-act="toplfmoff">Remove</button>' : ''}</div>
      ${TOP.lfmErr ? `<p class="hint">${esc(TOP.lfmErr)}</p>` : ''}</details>`;
  return `${head}${chips}${noGenres}
    <div class="tp-head"><div><h2>${title}</h2><p class="hint">${sub}</p></div>${make}</div>
    <div class="rows tp-list">${list.map((r, i) => rowHTML(r, i, c, counts)).join('')
      || emptyState('Nothing here yet', 'None of your top songs are in this genre.', { compact: true })}</div>
    ${lfmLine}`;
}

export function mount(c) { c.topEnsure?.(); }

export const actions = {
  toprange(c, el) { c.S.topRange = el.dataset.range; c.render(); },
  topgenre(c, el) { c.S.topGenre = el.dataset.all ? null : (el.dataset.genre ?? null); c.render(); },
  topretry(c) { c.TOP.err = null; c.topEnsure(true); c.render(); },
  async topplay(c, el) { await c.playFrom(el.dataset.id); },
  async topmake(c, el) {
    const genre = el.dataset.genre, range = c.S.topRange ?? 'short_term', win = windowOf(range);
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
