// The Discogs price proxy (worker/discogs-prices/index.mjs): only the two price calls,
// the app key only ever sent to Discogs, answers slimmed and cached.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle, route } from '../worker/discogs-prices/index.mjs';

const ENV = { DISCOGS_KEY: 'K', DISCOGS_SECRET: 'S', ALLOWED_ORIGINS: 'https://emmachilds98-wq.github.io' };
const PAGE = 'https://emmachilds98-wq.github.io';
const req = (path, origin = PAGE, method = 'GET') =>
  new Request('https://proxy.test' + path, { method, headers: origin ? { Origin: origin } : {} });
function memCache() {
  const m = new Map();
  return { m, match: async k => m.get(k.url)?.clone(), put: async (k, r) => { m.set(k.url, r); } };
}
function fakeFetch(answer) {
  const calls = [];
  const fn = async (url, init) => { calls.push({ url, auth: init.headers.Authorization }); return answer(url); };
  return Object.assign(fn, { calls });
}

test('routes only search and marketplace stats, with fixed vinyl parameters', () => {
  const s = route(new URL('https://p/search?artist=Burial&release_title=Untrue&type=master&per_page=100&token=x'));
  assert.equal(s.path, '/database/search?artist=Burial&release_title=Untrue&type=release&format=Vinyl&per_page=10');
  assert.equal(route(new URL('https://p/search?q=Burial+Untrue')).path, '/database/search?q=Burial+Untrue&type=release&format=Vinyl&per_page=10');
  assert.equal(route(new URL('https://p/stats/123?curr=gbp')).path, '/marketplace/stats/123?curr_abbr=GBP');
  assert.equal(route(new URL('https://p/stats/123?curr=XXX')).path, '/marketplace/stats/123');
  for (const bad of ['/search', '/stats/abc', '/stats/1/../../users/me', '/users/me', '/marketplace/price_suggestions/1', '/oauth/identity'])
    assert.equal(route(new URL('https://p' + bad)), null, bad);
});

test('a search goes to Discogs with the app key, comes back slim, and is cached', async () => {
  const cache = memCache();
  const f = fakeFetch(() => Response.json({ results: [{ id: 1, title: 'Burial - Untrue', master_id: 10, year: '2007', thumb: 'x', uri: '/r/1' }] }));
  const r = await handle(req('/search?artist=Burial&release_title=Untrue'), ENV, { cache, fetchFn: f });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('Access-Control-Allow-Origin'), PAGE);
  assert.deepEqual(await r.json(), { results: [{ id: 1, title: 'Burial - Untrue', master_id: 10, year: '2007' }] });
  assert.equal(f.calls.length, 1);
  assert.match(f.calls[0].url, /^https:\/\/api\.discogs\.com\/database\/search\?/);
  assert.equal(f.calls[0].auth, 'Discogs key=K, secret=S');
  const again = await handle(req('/search?artist=Burial&release_title=Untrue'), ENV, { cache, fetchFn: f });
  assert.equal(again.headers.get('X-Cache'), 'hit');
  assert.equal(f.calls.length, 1);
});

test('stats are slimmed to price and copies for sale; the key never appears in a reply', async () => {
  const f = fakeFetch(() => Response.json({ lowest_price: { value: 18.5, currency: 'GBP' }, num_for_sale: 6, blocked_from_sale: false, extra: 'K S' }));
  const r = await handle(req('/stats/42?curr=GBP'), ENV, { cache: memCache(), fetchFn: f });
  const text = await r.text();
  assert.deepEqual(JSON.parse(text), { lowest_price: { value: 18.5, currency: 'GBP' }, num_for_sale: 6, blocked_from_sale: false });
  assert.doesNotMatch(text + JSON.stringify([...r.headers]), /secret=|DISCOGS/);
});

test('other sites, other methods, unknown paths and a missing key are refused', async () => {
  const f = fakeFetch(() => Response.json({}));
  assert.equal((await handle(req('/stats/1', 'https://evil.example'), ENV, { cache: memCache(), fetchFn: f })).status, 403);
  assert.equal((await handle(req('/stats/1', PAGE, 'POST'), ENV, { cache: memCache(), fetchFn: f })).status, 405);
  assert.equal((await handle(req('/users/me'), ENV, { cache: memCache(), fetchFn: f })).status, 404);
  assert.equal((await handle(req('/stats/1'), {}, { cache: memCache(), fetchFn: f })).status, 503);
  assert.equal((await handle(req('/stats/1', 'http://localhost:5173'), ENV, { cache: memCache(), fetchFn: f })).status, 200);
  assert.equal((await handle(req('/stats/1', PAGE, 'OPTIONS'), ENV, { cache: memCache(), fetchFn: f })).status, 204);
  assert.equal(f.calls.length, 1);            // only the localhost GET reached Discogs
});

test('Discogs being busy is passed back with when to try again', async () => {
  const f = fakeFetch(() => new Response('', { status: 429, headers: { 'Retry-After': '12' } }));
  const r = await handle(req('/stats/1'), ENV, { cache: memCache(), fetchFn: f });
  assert.equal(r.status, 429);
  assert.equal(r.headers.get('Retry-After'), '12');
});
