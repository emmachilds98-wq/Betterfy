// @bundle screens vinyl 56
/* On vinyl: which of your albums you can buy on vinyl, and the cheapest copy for sale.
 *
 * The album list is your own library: every album with songs in your liked songs or
 * playlists, most songs first (an album you have eight songs from is one you'd want
 * on a record before one you have a single track from). Spotify knows nothing about
 * records, so prices come from the Discogs marketplace, through your own Discogs
 * token (the same one Settings › What's helping your picks keeps). Without a token
 * the screen still lists your albums with links that search Discogs and eBay for
 * the vinyl, cheapest first; it just can't put a price on the row.
 *
 * A price is the lowest asking price on Discogs across up to three vinyl pressings
 * of that album, before postage. The Discogs button opens every vinyl copy for sale,
 * cheapest first, so the real total (with postage to you) is one tap away.
 *
 * view() and the helpers below are pure; fetching lives in web/app/vinyl.js. */

export const CHECK_BATCH = 25;
export const PRESSINGS = 3;
/* Answers are kept until you ask again: a check is spent once, not every few days.
 * A price older than STALE_MS says how old it is, and "Re-check prices" takes those,
 * oldest first. "No vinyl found" is re-asked only after NONE_MS: new pressings are rare. */
export const DAY_MS = 24 * 3600 * 1000;
export const STALE_MS = 14 * DAY_MS;
export const NONE_MS = 90 * DAY_MS;

/** Which kept answers "Re-check prices" asks about: stale ones (and old "no vinyl"), oldest first. */
export function recheckQueue(albums, results, n, now = Date.now()) {
  return albums.filter(a => {
    const r = results?.[a.key];
    if (!r) return false;
    const age = now - (r.at ?? 0);
    return r.status === 'none' ? age >= NONE_MS : age >= STALE_MS;
  }).sort((x, y) => results[x.key].at - results[y.key].at).slice(0, n);
}

/** "today", "3 days ago", "5 weeks ago": how old a kept price is. */
export function ageText(at, now = Date.now()) {
  const d = Math.floor((now - (at ?? 0)) / DAY_MS);
  if (d < 1) return 'today';
  if (d < 14) return `${d} day${d === 1 ? '' : 's'} ago`;
  if (d < 60) return `${Math.floor(d / 7)} weeks ago`;
  return `${Math.floor(d / 30)} months ago`;
}

export const normArtist = s => String(s ?? '').toLowerCase().replace(/^the\s+/, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** "Discovery (Deluxe Edition) - Remastered 2011" → "Discovery": the title a record shop would use. */
export function cleanAlbum(s) {
  return String(s ?? '')
    .replace(/\s*[([][^)\]]*(deluxe|remaster|edition|expanded|anniversary|bonus|version|reissue|explicit|clean|mono|stereo)[^)\]]*[)\]]/gi, '')
    .replace(/\s+-\s+.*\b(deluxe|remaster\w*|edition|expanded|anniversary|version|single|ep)\b.*$/gi, '')
    .replace(/\s+-\s+(single|ep)$/gi, '')
    .trim();
}
export const normAlbum = s => cleanAlbum(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
export const albumKey = (artist, album) => normArtist(artist) + '|' + normAlbum(album);

/**
 * Every album in the library, once, most of your songs first.
 * `topIds` (optional): track ids from your own top songs, which push their albums up.
 */
export function albumsFromLibrary({ liked = [], playlists = [], isMirror = () => false, topIds = null } = {}) {
  const by = new Map();
  const add = t => {
    if (!t?.id || !t.album || !t.artists?.[0]?.name) return;
    if (t.albumType === 'compilation') return;           // "Now That's What I Call…" has no one artist to search for
    const artist = t.artists[0].name, k = albumKey(artist, t.album);
    if (!normAlbum(t.album)) return;
    let a = by.get(k);
    if (!a) by.set(k, a = { key: k, artist, artistId: t.artists[0].id ?? null, album: cleanAlbum(t.album) || t.album,
      type: t.albumType ?? null, year: String(t.released ?? '').slice(0, 4) || null, art: t.art ?? null, ids: new Set(), top: 0 });
    if (!a.art && t.art) a.art = t.art;
    if (a.ids.has(t.id)) return;
    a.ids.add(t.id);
    if (topIds?.has(t.id)) a.top++;
  };
  for (const t of liked) add(t);
  for (const p of playlists) { if (!p || isMirror(p)) continue; for (const t of p.tracks ?? []) add(t); }
  return [...by.values()].map(a => ({ ...a, songs: a.ids.size, ids: undefined }))
    .sort((a, b) => (b.songs + 3 * b.top) - (a.songs + 3 * a.top) || a.artist.localeCompare(b.artist) || a.album.localeCompare(b.album));
}

/** The Discogs search for one album's vinyl pressings. */
export function searchParams(a, { loose = false } = {}) {
  return loose
    ? { q: `${a.artist} ${a.album}`, type: 'release', format: 'Vinyl', per_page: '10' }
    : { artist: a.artist, release_title: a.album, type: 'release', format: 'Vinyl', per_page: '10' };
}

/** Of Discogs' search results, the ones that are this album, and up to `n` pressings to price.
 *  Pressings of the same master as the best match come first. */
export function pickPressings(results = [], a, n = PRESSINGS) {
  const want = normAlbum(a.album), who = normArtist(a.artist);
  const fits = results.filter(r => {
    const [ra, ...rest] = String(r?.title ?? '').split(' - ');
    const rt = normAlbum(rest.join(' - ') || ra), rn = normArtist(ra);
    return r?.id && (rt === want || rt.startsWith(want) || want.startsWith(rt)) && (!rest.length || rn.includes(who) || who.includes(rn));
  });
  if (!fits.length) return { masterId: null, ids: [] };
  const masterId = fits.find(r => r.master_id)?.master_id ?? null;
  const same = masterId ? fits.filter(r => r.master_id === masterId) : fits;
  const year = same.map(r => Number(r.year)).filter(Boolean).sort((x, y) => x - y)[0] ?? null;
  return { masterId, ids: [...new Set(same.map(r => r.id))].slice(0, n), year };
}

/** The cheapest of several /marketplace/stats answers ({ releaseId, stats }). */
export function cheapest(answers = []) {
  let best = null, forSale = 0;
  for (const { releaseId, stats } of answers) {
    const n = Number(stats?.num_for_sale) || 0;
    forSale += n;
    const p = stats?.lowest_price;
    if (!n || !p || !Number.isFinite(Number(p.value))) continue;
    if (!best || Number(p.value) < best.value) best = { value: Number(p.value), currency: p.currency ?? 'USD', releaseId };
  }
  return { best, forSale };
}

/** Where to buy: Discogs' vinyl copies cheapest first, and eBay sorted by price + postage. */
export function shopLinks(a, r = null, lang = 'en-GB') {
  const q = encodeURIComponent(`${a.artist} ${a.album} vinyl`);
  const discogs = r?.masterId
    ? `https://www.discogs.com/sell/list?master_id=${encodeURIComponent(r.masterId)}&format=Vinyl&sort=price%2Casc`
    : r?.releaseId
      ? `https://www.discogs.com/sell/release/${encodeURIComponent(r.releaseId)}?sort=price%2Casc`
      : `https://www.discogs.com/search/?q=${encodeURIComponent(`${a.artist} ${a.album}`)}&type=all&format_exact=Vinyl`;
  return { discogs, ebay: `https://${ebayHost(lang)}/sch/i.html?_nkw=${q}&_sop=15` };
}

/** The eBay site for the listener's language, so prices and postage are local. */
export function ebayHost(lang = '') {
  const l = String(lang).toLowerCase();
  if (l === 'en-gb' || l === 'en-ie') return l === 'en-ie' ? 'www.ebay.ie' : 'www.ebay.co.uk';
  if (l === 'en-au') return 'www.ebay.com.au';
  if (l === 'en-ca' || l === 'fr-ca') return 'www.ebay.ca';
  const two = l.slice(0, 2);
  return { de: 'www.ebay.de', fr: 'www.ebay.fr', it: 'www.ebay.it', es: 'www.ebay.es', nl: 'www.ebay.nl' }[two] ?? 'www.ebay.com';
}

export function money(p, lang) {
  if (!p) return '';
  try { return new Intl.NumberFormat(lang || undefined, { style: 'currency', currency: p.currency || 'USD' }).format(p.value); }
  catch { return `${p.value.toFixed(2)} ${p.currency ?? ''}`.trim(); }
}

/** The rows to show, for the filter and order picked. */
export function rowsFor(albums, results, { show = 'all', order = 'songs' } = {}) {
  let rows = albums.map(a => ({ a, r: results?.[a.key] ?? null }));
  if (show === 'sale') rows = rows.filter(x => x.r?.price);
  if (show === 'unchecked') rows = rows.filter(x => !x.r);
  if (order === 'price') rows.sort((x, y) => (x.r?.price?.value ?? Infinity) - (y.r?.price?.value ?? Infinity));
  return rows;
}

export function counts(albums, results) {
  let checked = 0, sale = 0, none = 0;
  for (const a of albums) { const r = results?.[a.key]; if (!r) continue; checked++; if (r.price) sale++; else if (r.status === 'none') none++; }
  return { total: albums.length, checked, sale, none };
}

function rowHTML({ a, r }, c) {
  const { esc } = c, lang = c.lang ?? 'en-GB';
  const L = shopLinks(a, r, lang);
  const thumb = a.art ? `<img class="thumb" src="${esc(a.art)}" alt="" loading="lazy" width="44" height="44">` : '<span class="thumb"></span>';
  let price;
  if (!r) price = `<span class="sub">Not checked</span>`;
  else if (r.status === 'err') price = `<span class="sub" title="${esc(r.err ?? '')}">Couldn’t check</span>`;
  else if (r.price) {
    const old = (c.now ?? Date.now()) - (r.at ?? 0) >= STALE_MS ? ` · ${ageText(r.at, c.now)}` : '';
    price = `<span class="vy-price"><b>${esc(money(r.price, lang))}</b><span class="sub">${r.forSale} for sale${esc(old)}</span></span>`;
  }
  else if (r.status === 'found') price = `<span class="sub">On vinyl · none for sale now</span>`;
  else price = `<span class="sub">No vinyl found</span>`;
  const meta = [a.artist, `${a.songs} of your song${a.songs === 1 ? '' : 's'}`, r?.year || a.year].filter(Boolean);
  return `<div class="row vy-row" data-flip data-key="${esc('vy:' + a.key)}">${thumb}
    <div class="main"><div class="ttl">${esc(a.album)}</div><div class="sub">${esc(meta.join(' · '))}</div></div>
    ${price}
    <div class="acts"><a class="b sm${r?.price ? ' p' : ''}" href="${esc(L.discogs)}" target="_blank" rel="noopener" aria-label="${esc(a.album)} on Discogs, cheapest first">Discogs</a>
      <a class="b sm" href="${esc(L.ebay)}" target="_blank" rel="noopener" aria-label="${esc(a.album)} on eBay, cheapest first">eBay</a></div></div>`;
}

export function view(c) {
  const { S, VINYL, esc, emptyState, LS } = c;
  const ib = c.infoBtn ?? (() => '');
  const info = ib('vinyl', 'On vinyl', `<p>Every album you have songs from, most of your songs first. Prices are the lowest asking price on the Discogs marketplace across up to ${PRESSINGS} vinyl pressings, before postage.</p>
    <p>The Discogs button opens every vinyl copy for sale, cheapest first, where you can see postage to you. eBay opens a search sorted by price plus postage.</p>
    <p>Prices need your Discogs token (free, from discogs.com › Settings › Developers). Only artist and album names and your token are sent, to Discogs. Answers are kept on this device until you re-check them, so each album costs your token once.</p>`);
  const head = `<h1>On vinyl</h1><p class="lede">Which of your albums you can buy on vinyl, and the cheapest copy.${info}</p>`;
  const albums = c.vinylAlbums();
  if (!albums.length) return head + emptyState('No albums yet', 'Once your library has loaded, your albums show here.', { compact: true });
  const token = !!LS.getItem('bf_discogs');
  const res = VINYL.results ?? {};
  const n = counts(albums, res);
  const show = S.vinylShow ?? 'all', order = S.vinylOrder ?? 'songs';
  const tokenBox = token ? '' : `<div class="note vy-token"><p><b>Add a Discogs token to see prices.</b> It’s free: sign in at Discogs, then Settings › Developers › Generate new token. Until then, the buttons search Discogs and eBay for you.</p>
      <div class="rowbtns"><input id="vinylTok" aria-label="Discogs personal access token" placeholder="Discogs token" autocomplete="off" spellcheck="false" size="30">
        <button class="b sm p" data-act="vinyltok">Save and check prices</button>
        <a class="b sm" href="https://www.discogs.com/settings/developers" target="_blank" rel="noopener">Get a token</a></div></div>`;
  const left = n.total - n.checked;
  const status = VINYL.busy
    ? `<p class="hint" role="status">Checking ${esc(VINYL.now ?? '')}… ${VINYL.done ?? 0} of ${VINYL.want ?? 0} <button class="b sm" data-act="vinylstop">Stop</button></p>`
    : VINYL.err ? `<p class="hint" role="status">${esc(VINYL.err)}</p>` : '';
  const checkBtn = token && !VINYL.busy && left > 0
    ? `<button class="b sm p" data-act="vinylcheck">Check ${Math.min(CHECK_BATCH, left)} more</button>`
    : '';
  // Only prices old enough to have moved: a fresh one is never asked about again.
  const due = token && !VINYL.busy ? recheckQueue(albums, res, Infinity, c.now).length : 0;
  const recheck = due ? `<button class="b sm" data-act="vinylrecheck">Re-check ${Math.min(CHECK_BATCH, due)} older prices</button>` : '';
  const segShow = `<div class="seg" role="group" aria-label="Show">${[['all', 'All', n.total], ['sale', 'For sale', n.sale], ['unchecked', 'Not checked', left]].map(([v, l, k]) =>
    `<button data-act="vinylshow" data-v="${v}" aria-pressed="${show === v}">${l} <span class="n">${k}</span></button>`).join('')}</div>`;
  const segOrder = `<div class="seg" role="group" aria-label="Order">${[['songs', 'Most of your songs'], ['price', 'Cheapest']].map(([v, l]) =>
    `<button data-act="vinylorder" data-v="${v}" aria-pressed="${order === v}">${l}</button>`).join('')}</div>`;
  const summary = token
    ? `<p class="hint">${n.checked} of ${n.total} albums checked · <b>${n.sale}</b> on vinyl for sale now${n.none ? ` · ${n.none} with no vinyl found` : ''}</p>`
    : `<p class="hint">${n.total} albums in your library</p>`;
  const page = S.vinylPage ?? 60;
  const rows = rowsFor(albums, res, { show, order });
  const more = rows.length > page ? `<div class="rowbtns"><button class="b sm" data-act="vinylmore">Show ${Math.min(60, rows.length - page)} more</button></div>` : '';
  return `${head}${tokenBox}${summary}<div class="rowbtns">${checkBtn}${recheck}</div>${status}${segShow}${segOrder}
    <div class="rows vy-list">${rows.slice(0, page).map(x => rowHTML(x, c)).join('')
      || emptyState('Nothing here', show === 'sale' ? 'None of the albums checked so far has a vinyl copy for sale. Check more.' : 'Every album has been checked.', { compact: true })}</div>${more}`;
}

export function mount(c) { c.vinylEnsure?.(); }

export const actions = {
  vinylshow(c, el) { c.S.vinylShow = el.dataset.v; c.S.vinylPage = 60; c.render(); },
  vinylorder(c, el) { c.S.vinylOrder = el.dataset.v; c.render(); },
  vinylmore(c) { c.S.vinylPage = (c.S.vinylPage ?? 60) + 60; c.render(); },
  vinylcheck(c) { c.vinylCheck(CHECK_BATCH); },
  vinylrecheck(c) { c.vinylCheck(CHECK_BATCH, { again: true }); },
  vinylstop(c) { c.vinylStop(); },
  vinyltok(c) {
    const v = (c.$('#vinylTok')?.value ?? '').trim();
    if (!v) return;
    c.LS.setItem('bf_discogs', v);
    c.toast('Discogs token saved.');
    c.render();
    c.vinylCheck(CHECK_BATCH);
  },
};
