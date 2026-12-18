// On vinyl (web/screens/vinyl.mjs): your albums, their vinyl pressings on Discogs, the cheapest copy.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as V from '../web/screens/vinyl.mjs';

const A = (id, name) => ({ id, name });
const T = (id, artist, album, extra = {}) => ({ id, name: id, artists: [artist], album, albumType: 'album', released: '2001-03-12', ...extra });
const daft = A('a1', 'Daft Punk'), burial = A('a2', 'Burial');

test('albums come from liked songs and playlists, once each, most of your songs first', () => {
  const liked = [T('t1', daft, 'Discovery'), T('t2', daft, 'Discovery'), T('t3', burial, 'Untrue')];
  const playlists = [
    { id: 'p1', name: 'House', tracks: [T('t1', daft, 'Discovery'), T('t4', daft, 'Discovery (Deluxe Edition)')] },
    { id: 'pAll', name: 'All Songs', tracks: [T('t9', burial, 'Untrue'), T('t8', burial, 'Untrue')] },
    { id: 'p2', name: 'Mix', tracks: [T('t5', A('x', 'Various'), 'Hits 2020', { albumType: 'compilation' })] },
  ];
  const out = V.albumsFromLibrary({ liked, playlists, isMirror: p => p.name === 'All Songs' });
  assert.deepEqual(out.map(a => [a.album, a.songs]), [['Discovery', 3], ['Untrue', 1]]);
  assert.equal(out[0].year, '2001');
});

test('your top songs push their album up', () => {
  const liked = [T('t1', daft, 'Discovery'), T('t2', daft, 'Discovery'), T('t3', burial, 'Untrue')];
  const out = V.albumsFromLibrary({ liked, topIds: new Set(['t3']) });
  assert.equal(out[0].album, 'Untrue');
});

test('album titles are cleaned the way a record shop would list them', () => {
  assert.equal(V.cleanAlbum('Discovery (Deluxe Edition)'), 'Discovery');
  assert.equal(V.cleanAlbum('Abbey Road - Remastered 2019'), 'Abbey Road');
  assert.equal(V.cleanAlbum('Archangel - Single'), 'Archangel');
  assert.equal(V.cleanAlbum('Kind of Blue'), 'Kind of Blue');
});

test('pressings: only results that are this album, same master first, at most three', () => {
  const a = { artist: 'Burial', album: 'Untrue' };
  const results = [
    { id: 1, title: 'Burial - Untrue', master_id: 10, year: '2007', country: 'UK', label: ['Hyperdub'], format: ['Vinyl', 'LP', 'Album', 'Vinyl'] },
    { id: 2, title: 'Burial - Untrue', master_id: 10, year: '2017' },
    { id: 3, title: 'Burial - Rival Dealer', master_id: 11 },
    { id: 4, title: 'Someone Else - Untrue', master_id: 12 },
    { id: 5, title: 'Burial - Untrue', master_id: 10 },
    { id: 6, title: 'Burial - Untrue', master_id: 10 },
  ];
  const p = V.pickPressings(results, a);
  assert.deepEqual([p.masterId, p.ids, p.year], [10, [1, 2, 5], 2007]);
  assert.deepEqual(p.about[1], { year: '2007', country: 'UK', label: 'Hyperdub', format: ['LP', 'Album'] });
  assert.equal(V.pressingLine(p.about[1]), '2007 · UK · Hyperdub · LP, Album');
  assert.deepEqual(V.pickPressings([], a).ids, []);
});

test('the cheapest copy is the lowest price among pressings with copies for sale', () => {
  const r = V.cheapest([
    { releaseId: 1, stats: { num_for_sale: 4, lowest_price: { value: 30, currency: 'GBP' } } },
    { releaseId: 2, stats: { num_for_sale: 2, lowest_price: { value: 18.5, currency: 'GBP' } } },
    { releaseId: 3, stats: { num_for_sale: 0, lowest_price: null } },
    { releaseId: 4, stats: null },
  ]);
  assert.deepEqual(r, { best: { value: 18.5, currency: 'GBP', releaseId: 2 }, forSale: 6 });
  assert.equal(V.cheapest([{ releaseId: 1, stats: { num_for_sale: 0 } }]).best, null);
});

test('shop links: Discogs vinyl copies cheapest first, eBay by price plus postage on the local site', () => {
  const a = { artist: 'Burial', album: 'Untrue' };
  assert.match(V.shopLinks(a, { masterId: 10 }).discogs, /sell\/list\?master_id=10&format=Vinyl&sort=price%2Casc/);
  assert.match(V.shopLinks(a, { releaseId: 7 }).discogs, /sell\/release\/7\?sort=price%2Casc/);
  assert.match(V.shopLinks(a, null).discogs, /search\/\?q=Burial%20Untrue.*format_exact=Vinyl/);
  assert.match(V.shopLinks(a, null, 'en-GB').ebay, /^https:\/\/www\.ebay\.co\.uk\/sch\/i\.html\?_nkw=Burial%20Untrue%20vinyl&_sop=15$/);
  assert.equal(V.ebayHost('de-DE'), 'www.ebay.de');
  assert.equal(V.ebayHost('en-US'), 'www.ebay.com');
});

test('more shops: Amazon vinyl cheapest first on the local site, Google Shopping, Juno, Bandcamp', () => {
  const L = V.shopLinks({ artist: 'Burial', album: 'Untrue' }, null, 'en-GB');
  assert.equal(L.amazon, 'https://www.amazon.co.uk/s?k=Burial%20Untrue%20vinyl&i=popular&s=price-asc-rank');
  assert.equal(V.amazonHost('de-DE'), 'www.amazon.de');
  assert.equal(V.amazonHost('en-US'), 'www.amazon.com');
  assert.match(L.google, /google\.com\/search\?q=Burial%20Untrue%20vinyl&udm=28/);
  assert.match(L.juno, /juno\.co\.uk\/search\/\?q%5Ball%5D%5B%5D=Burial%20Untrue/);
  assert.match(L.bandcamp, /bandcamp\.com\/search\?q=Burial%20Untrue&item_type=a/);
});

test('rows: filter to for sale, order by cheapest', () => {
  const albums = [{ key: 'a' }, { key: 'b' }, { key: 'c' }];
  const res = { a: { price: { value: 20 } }, b: { price: { value: 9 } }, c: { status: 'none' } };
  assert.deepEqual(V.rowsFor(albums, res, { show: 'sale', order: 'price' }).map(x => x.a.key), ['b', 'a']);
  assert.deepEqual(V.counts(albums, res), { total: 3, checked: 3, sale: 2, none: 1 });
});

test('the view: a token ask without a token, prices and links with one', () => {
  const albums = V.albumsFromLibrary({ liked: [T('t1', burial, 'Untrue', { art: 'https://i/x.jpg' })] });
  const base = { S: {}, esc: s => String(s ?? ''), emptyState: (t, b) => `<e>${t}</e>`, vinylAlbums: () => albums, lang: 'en-GB' };
  const noTok = V.view({ ...base, VINYL: { results: {} }, LS: { getItem: () => null } });
  assert.match(noTok, /Connect Discogs/);
  assert.match(noTok, /hmv\.com\/search/);
  assert.match(noTok, /ebay\.co\.uk/);
  assert.match(noTok, /amazon\.co\.uk/);
  const k = albums[0].key;
  const withTok = V.view({ ...base, LS: { getItem: () => 'tok' },
    VINYL: { who: { user: 'diggus', curr: 'GBP' }, results: { [k]: { status: 'found', masterId: 10, releaseId: 7, pressing: { year: '2017', country: 'UK' }, price: { value: 18.5, currency: 'GBP' }, forSale: 6 } } } });
  assert.doesNotMatch(withTok, /Connect Discogs to see/);
  assert.match(withTok, /Connected to Discogs as <b>diggus<\/b> · prices in GBP/);
  assert.match(withTok, /sell\/release\/7\?sort=price%2Casc/);
  assert.match(withTok, /Discogs · 6 for sale · 2017 UK/);
  assert.match(withTok, /£18\.50/);
  assert.match(withTok, /master_id=10/);
});

test('currency: the listener region, euro languages, a safe default', () => {
  assert.equal(V.currencyFor('en-GB'), 'GBP');
  assert.equal(V.currencyFor('de-DE'), 'EUR');
  assert.equal(V.currencyFor('en-US'), 'USD');
  assert.equal(V.currencyFor('en-AU'), 'AUD');
  assert.ok(V.CURRENCIES.includes(V.currencyFor('xx')));
});

test('HMV only where it sells: the UK', () => {
  assert.match(V.shopLinks({ artist: 'Burial', album: 'Untrue' }, null, 'en-GB').hmv, /^https:\/\/hmv\.com\/search\?searchtext=Burial%20Untrue%20vinyl$/);
  assert.equal(V.shopLinks({ artist: 'Burial', album: 'Untrue' }, null, 'en-US').hmv, null);
});
