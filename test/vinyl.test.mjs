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
    { id: 1, title: 'Burial - Untrue', master_id: 10, year: '2007' },
    { id: 2, title: 'Burial - Untrue', master_id: 10, year: '2017' },
    { id: 3, title: 'Burial - Rival Dealer', master_id: 11 },
    { id: 4, title: 'Someone Else - Untrue', master_id: 12 },
    { id: 5, title: 'Burial - Untrue', master_id: 10 },
    { id: 6, title: 'Burial - Untrue', master_id: 10 },
  ];
  assert.deepEqual(V.pickPressings(results, a), { masterId: 10, ids: [1, 2, 5], year: 2007 });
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
  assert.match(noTok, /Add a Discogs token/);
  assert.match(noTok, /ebay\.co\.uk/);
  const k = albums[0].key;
  const withTok = V.view({ ...base, LS: { getItem: () => 'tok' },
    VINYL: { results: { [k]: { status: 'found', masterId: 10, price: { value: 18.5, currency: 'GBP' }, forSale: 6 } } } });
  assert.doesNotMatch(withTok, /Add a Discogs token/);
  assert.match(withTok, /£18\.50/);
  assert.match(withTok, /6 for sale/);
  assert.match(withTok, /master_id=10/);
});

test('kept answers: re-check takes only prices old enough to have moved, oldest first, and old "no vinyl" last of all', () => {
  const now = 1000 * V.DAY_MS;
  const albums = ['a', 'b', 'c', 'd', 'e'].map(k => ({ key: k }));
  const results = {
    a: { status: 'found', at: now - 2 * V.DAY_MS },              // fresh: not asked again
    b: { status: 'found', at: now - 20 * V.DAY_MS },
    c: { status: 'found', at: now - 40 * V.DAY_MS },
    d: { status: 'none', at: now - 30 * V.DAY_MS },              // no vinyl, recently: left alone
    e: { status: 'none', at: now - 100 * V.DAY_MS },
  };
  assert.deepEqual(V.recheckQueue(albums, results, 10, now).map(a => a.key), ['e', 'c', 'b']);
  assert.deepEqual(V.recheckQueue(albums, results, 1, now).map(a => a.key), ['e']);
  assert.deepEqual(V.recheckQueue(albums, {}, 10, now), []);
});

test('a kept price says how old it is', () => {
  const now = 1000 * V.DAY_MS;
  assert.equal(V.ageText(now - 3600e3, now), 'today');
  assert.equal(V.ageText(now - 3 * V.DAY_MS, now), '3 days ago');
  assert.equal(V.ageText(now - 21 * V.DAY_MS, now), '3 weeks ago');
  assert.equal(V.ageText(now - 95 * V.DAY_MS, now), '3 months ago');
});
