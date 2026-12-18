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
export const FRESH_MS = 3 * 24 * 3600 * 1000;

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
  const ids = [...new Set(same.map(r => r.id))].slice(0, n);
  const about = {};
  for (const r of same) if (ids.includes(r.id) && !about[r.id]) about[r.id] = pressingOf(r);
  return { masterId, ids, year, about };
}

/** What a buyer needs to tell pressings apart: year, country, label, format words. */
export function pressingOf(r = {}) {
  const fmt = [...new Set((r.format ?? []).filter(f => !/^vinyl$/i.test(f)))].slice(0, 3);
  return { year: r.year ? String(r.year) : null, country: r.country ?? null, label: r.label?.[0] ?? null, format: fmt };
}

/** "2017 · UK · Hyperdub · LP, Album" */
export function pressingLine(p) {
  if (!p) return '';
  return [p.year, p.country, p.label, p.format?.length ? p.format.join(', ') : null].filter(Boolean).join(' · ');
}

/** Currencies the Discogs marketplace can price in, and a guess from the listener's language
 *  for before their Discogs account has said which one they use. */
export const CURRENCIES = ['USD', 'GBP', 'EUR', 'CAD', 'AUD', 'JPY', 'CHF', 'MXN', 'BRL', 'NZD', 'SEK', 'ZAR'];
export function currencyFor(lang = '') {
  const l = String(lang).toLowerCase(), region = l.split('-')[1] ?? '';
  const byRegion = { gb: 'GBP', us: 'USD', ca: 'CAD', au: 'AUD', nz: 'NZD', jp: 'JPY', ch: 'CHF', mx: 'MXN', br: 'BRL', se: 'SEK', za: 'ZAR' };
  if (byRegion[region]) return byRegion[region];
  if (['de', 'fr', 'it', 'es', 'nl', 'pt', 'fi', 'el', 'sk', 'sl', 'et', 'lv', 'lt'].includes(l.slice(0, 2)) || region === 'ie') return 'EUR';
  if (l.slice(0, 2) === 'ja') return 'JPY';
  if (l.slice(0, 2) === 'sv') return 'SEK';
  return l === 'en' ? 'GBP' : 'USD';
}

/** One pressing's listings for sale, cheapest first: where the price on the row comes from. */
export const releaseSaleUrl = id => `https://www.discogs.com/sell/release/${encodeURIComponent(id)}?sort=price%2Casc`;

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
  const plain = encodeURIComponent(`${a.artist} ${a.album}`);
  return { discogs, ebay: `https://${ebayHost(lang)}/sch/i.html?_nkw=${q}&_sop=15`,
    // Amazon's CDs & Vinyl department, lowest price first.
    amazon: `https://${amazonHost(lang)}/s?k=${q}&i=popular&s=price-asc-rank`,
    // Google Shopping: one search across many record shops at once.
    google: `https://www.google.com/search?q=${q}&udm=28`,
    juno: `https://www.juno.co.uk/search/?q%5Ball%5D%5B%5D=${plain}`,
    // HMV: new, sealed copies from an official UK store. Only offered where it ships from (the UK).
    hmv: isUK(lang) ? `https://hmv.com/search?searchtext=${q}` : null,
    bandcamp: `https://bandcamp.com/search?q=${plain}&item_type=a` };
}

export const isUK = lang => ['en-gb', 'en-ie', 'en'].includes(String(lang).toLowerCase());

/** The Amazon site for the listener's language. */
export function amazonHost(lang = '') {
  const l = String(lang).toLowerCase();
  if (l === 'en-gb' || l === 'en-ie') return 'www.amazon.co.uk';
  if (l === 'en-au') return 'www.amazon.com.au';
  if (l === 'en-ca' || l === 'fr-ca') return 'www.amazon.ca';
  return { de: 'www.amazon.de', fr: 'www.amazon.fr', it: 'www.amazon.it', es: 'www.amazon.es', nl: 'www.amazon.nl', ja: 'www.amazon.co.jp' }[l.slice(0, 2)] ?? 'www.amazon.com';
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
    const where = pressingLine(r.pressing);
    price = `<a class="vy-price" href="${esc(releaseSaleUrl(r.releaseId))}" target="_blank" rel="noopener"
      title="Cheapest copy of this pressing on Discogs${where ? ': ' + esc(where) : ''}. Before postage."
      aria-label="${esc(money(r.price, lang))}, cheapest copy on Discogs${where ? ', ' + esc(where) : ''}"><b>${esc(money(r.price, lang))}</b><span class="sub">Discogs · ${r.forSale} for sale${r.pressing?.year || r.pressing?.country ? ' · ' + esc([r.pressing.year, r.pressing.country].filter(Boolean).join(' ')) : ''}</span></a>`;
  }
  else if (r.status === 'found') price = `<span class="sub">On vinyl · none on Discogs now</span>`;
  else price = `<span class="sub">No vinyl found</span>`;
  const meta = [a.artist, `${a.songs} of your song${a.songs === 1 ? '' : 's'}`, r?.year || a.year].filter(Boolean);
  return `<div class="row vy-row" data-flip data-key="${esc('vy:' + a.key)}">${thumb}
    <div class="main"><div class="ttl">${esc(a.album)}</div><div class="sub">${esc(meta.join(' · '))}</div></div>
    ${price}
    <div class="acts"><a class="b sm" href="${esc(L.amazon)}" target="_blank" rel="noopener" aria-label="${esc(a.album)} on Amazon, cheapest first">Amazon</a>
      ${L.hmv ? `<a class="b sm" href="${esc(L.hmv)}" target="_blank" rel="noopener" aria-label="${esc(a.album)} at HMV">HMV</a>` : ''}
      <a class="b sm" href="${esc(L.google)}" target="_blank" rel="noopener" aria-label="${esc(a.album)} across shops on Google Shopping">All shops</a>
      <details class="vy-more"><summary class="b sm" aria-label="More shops for ${esc(a.album)}">More</summary><div class="vy-menu">
        <a href="${esc(L.juno)}" target="_blank" rel="noopener">Juno Records <span class="sub">new copies</span></a>
        <a href="${esc(L.bandcamp)}" target="_blank" rel="noopener">Bandcamp <span class="sub">straight from the artist</span></a>
        <a href="${esc(L.ebay)}" target="_blank" rel="noopener">eBay <span class="sub">new and used, price + postage</span></a>
        <a href="${esc(L.discogs)}" target="_blank" rel="noopener">Discogs <span class="sub">every pressing, mostly used, worldwide sellers</span></a></div></details></div></div>`;
}

export function view(c) {
  const { S, VINYL, esc, emptyState, LS } = c;
  const ib = c.infoBtn ?? (() => '');
  const info = ib('vinyl', 'On vinyl', `<p>Every album you have songs from, most of your songs first. Prices are the lowest asking price on the Discogs marketplace across up to ${PRESSINGS} vinyl pressings, before postage.</p>
    <p>Buttons go new-copy shops first: Amazon (CDs &amp; Vinyl, cheapest first), HMV in the UK, and All shops (Google Shopping, many record shops in one search). More has Juno Records, Bandcamp, eBay and Discogs.</p>
    <p>The price shown is the Discogs one, a fallback: Discogs is mostly used copies from sellers worldwide, so check the condition and where it ships from. Amazon, HMV and the other shops don’t let a page like this read their prices (they need a server and a seller account), so their buttons open the search instead.</p>
    <p>The price links to that exact pressing’s copies for sale, cheapest at the top, so the first listing you see is the one priced here. Prices need Discogs connected with your token (free, from discogs.com › Settings › Developers), and come in the currency your Discogs account uses. Only artist and album names and your token are sent, to Discogs. Answers are kept on this device for three days.</p>`);
  const head = `<h1>On vinyl</h1><p class="lede">Which of your albums you can buy on vinyl, and the cheapest copy.${info}</p>`;
  const albums = c.vinylAlbums();
  if (!albums.length) return head + emptyState('No albums yet', 'Once your library has loaded, your albums show here.', { compact: true });
  const token = !!LS.getItem('bf_discogs');
  const res = VINYL.results ?? {};
  const n = counts(albums, res);
  const show = S.vinylShow ?? 'all', order = S.vinylOrder ?? 'songs';
  const who = VINYL.who;
  const tokenBox = token
    ? `<p class="hint vy-conn">${who?.user ? `Connected to Discogs as <b>${esc(who.user)}</b>` : who?.err ? esc(who.err) : 'Connecting to Discogs…'}${who?.curr ? ` · prices in ${esc(who.curr)}` : ''}
        <button class="b sm" data-act="vinyloff">Disconnect</button></p>`
    : `<div class="note vy-token"><p><b>Connect Discogs to see prices.</b> Sign in at Discogs, open Settings › Developers, tap <i>Generate new token</i> and paste it here. It’s free and stays on this device. Until then, the buttons search the shops for you.</p>
      <div class="rowbtns"><input id="vinylTok" aria-label="Discogs personal access token" placeholder="Discogs token" autocomplete="off" spellcheck="false" size="30">
        <button class="b sm p" data-act="vinyltok">Connect</button>
        <a class="b sm" href="https://www.discogs.com/settings/developers" target="_blank" rel="noopener">Get a token</a></div></div>`;
  const left = n.total - n.checked;
  const status = VINYL.busy
    ? `<p class="hint" role="status">Checking ${esc(VINYL.now ?? '')}… ${VINYL.done ?? 0} of ${VINYL.want ?? 0} <button class="b sm" data-act="vinylstop">Stop</button></p>`
    : VINYL.err ? `<p class="hint" role="status">${esc(VINYL.err)}</p>` : '';
  const checkBtn = token && !VINYL.busy && left > 0
    ? `<button class="b sm p" data-act="vinylcheck">Check ${Math.min(CHECK_BATCH, left)} more</button>`
    : '';
  const recheck = token && !VINYL.busy && n.checked ? `<button class="b sm" data-act="vinylrecheck">Re-check prices</button>` : '';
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
  async vinyltok(c, el) {
    const v = (c.$('#vinylTok')?.value ?? '').trim();
    if (!v) return;
    el.disabled = true;
    const who = await c.vinylConnect(v);
    el.disabled = false;
    if (!who?.user) { c.toast(who?.err ?? 'Couldn’t connect to Discogs.'); return; }
    c.toast(`Connected to Discogs as ${who.user}.`);
    c.render();
    c.vinylCheck(CHECK_BATCH);
  },
  vinyloff(c) { c.vinylDisconnect(); c.toast('Discogs disconnected. Prices already found stay until they’re three days old.'); c.render(); },
};
