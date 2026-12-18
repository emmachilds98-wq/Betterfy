/* Betterfy's Discogs price proxy: a Cloudflare Worker that lets anyone see vinyl
 * prices on the On vinyl screen without a Discogs token of their own.
 *
 * It holds the Betterfy Discogs app's consumer key and secret as encrypted Worker
 * secrets (DISCOGS_KEY, DISCOGS_SECRET), never in the repo or the page, and answers
 * exactly the two calls a price needs, nothing else:
 *   GET /search?artist=&release_title=   or   ?q=     → vinyl releases (id, title, master_id, year)
 *   GET /stats/<release id>[?curr=EUR]               → lowest asking price and copies for sale
 * Parameters are rebuilt from an allowlist, so the key can't be pointed at any other
 * Discogs endpoint, user, collection or marketplace action.
 *
 * Discogs gives one app key 60 requests a minute, shared by everyone, so answers are
 * cached at the edge (search 7 days, prices 6 hours) and a 429 is passed back with
 * Retry-After for the page to wait on. Browsers are only served from ALLOWED_ORIGINS.
 *
 * Hosting: Netlify (netlify/functions/discogs.mjs wraps handle()). It first ran on a
 * Cloudflare Worker, but Discogs throttles every Cloudflare Worker as one caller
 * (measured 2026-12-18: 429 from 9 regions, one shared counter over 100 a minute). */

const API = 'https://api.discogs.com';
const UA = 'Betterfy/1.0 +https://emmachilds98-wq.github.io/Betterfy/';
const CURRENCIES = new Set(['USD', 'GBP', 'EUR', 'CAD', 'AUD', 'JPY', 'CHF', 'MXN', 'BRL', 'NZD', 'SEK', 'ZAR']);
const SEARCH_TTL = 7 * 24 * 3600, STATS_TTL = 6 * 3600, MISS_TTL = 24 * 3600;
const DEFAULT_ORIGINS = ['https://emmachilds98-wq.github.io'];

const clip = s => String(s ?? '').slice(0, 200);

function originOk(origin, env) {
  if (!origin) return true;                                   // not a browser page (curl, tests): CORS doesn't apply
  const list = String(env.ALLOWED_ORIGINS ?? '').split(',').map(s => s.trim()).filter(Boolean);
  if ((list.length ? list : DEFAULT_ORIGINS).includes(origin)) return true;
  return /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
}

function reply(body, status, origin, extra = {}) {
  const h = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', Vary: 'Origin', ...extra };
  if (origin) Object.assign(h, { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Access-Control-Max-Age': '86400', 'Access-Control-Expose-Headers': 'X-Cache, Retry-After' });
  return new Response(body === null || typeof body === 'string' ? body : JSON.stringify(body), { status, headers: h });
}

/** The one Discogs URL a request maps to, and how long to keep its answer; null for anything else. */
export function route(url) {
  const p = url.searchParams;
  if (url.pathname === '/search') {
    const q = new URLSearchParams();
    if (p.get('q')) q.set('q', clip(p.get('q')));
    else if (p.get('artist') && p.get('release_title')) { q.set('artist', clip(p.get('artist'))); q.set('release_title', clip(p.get('release_title'))); }
    else return null;
    q.set('type', 'release'); q.set('format', 'Vinyl'); q.set('per_page', '10');
    return { path: '/database/search?' + q, ttl: SEARCH_TTL, slim: slimSearch };
  }
  const m = url.pathname.match(/^\/stats\/(\d{1,10})$/);
  if (m) {
    const curr = String(p.get('curr') ?? '').toUpperCase();
    return { path: '/marketplace/stats/' + m[1] + (CURRENCIES.has(curr) ? '?curr_abbr=' + curr : ''), ttl: STATS_TTL, slim: slimStats };
  }
  return null;
}

/** Only what On vinyl reads: no thumbnails, URIs or community data go back out. */
export const slimSearch = j => ({ results: (j?.results ?? []).map(r => ({ id: r.id, title: r.title, master_id: r.master_id ?? null, year: r.year ?? null })) });
export const slimStats = j => ({ lowest_price: j?.lowest_price ?? null, num_for_sale: j?.num_for_sale ?? 0, blocked_from_sale: !!j?.blocked_from_sale });

/** On Netlify there's no Cache API: its CDN keeps the answer instead. Netlify ignores Vary,
 *  so Netlify-Vary keys it by Origin too; otherwise an answer cached for a request with no
 *  Origin (no CORS headers) would be served to the page and the browser would refuse it. */
const edgeCache = ttl => ({ 'Netlify-CDN-Cache-Control': `public, max-age=${ttl}, durable`, 'Netlify-Vary': 'header=Origin' });

export async function handle(request, env, { cache = globalThis.caches?.default, fetchFn = fetch } = {}) {
  const origin = request.headers.get('Origin');
  if (!originOk(origin, env)) return reply({ error: 'origin not allowed' }, 403, null);
  if (request.method === 'OPTIONS') return reply(null, 204, origin);
  if (request.method !== 'GET') return reply({ error: 'GET only' }, 405, origin);
  const url = new URL(request.url);
  const r = route(url);
  if (!r) return reply({ error: 'not found' }, 404, origin);
  if (!env.DISCOGS_KEY || !env.DISCOGS_SECRET) return reply({ error: 'proxy not configured' }, 503, origin);

  const cacheKey = new Request('https://discogs-cache.internal' + r.path);
  const hit = cache && await cache.match(cacheKey);
  if (hit) return reply(await hit.text(), hit.status, origin, { 'X-Cache': 'hit' });

  const up = await fetchFn(API + r.path, { headers: {
    'User-Agent': UA, Accept: 'application/json',
    Authorization: `Discogs key=${env.DISCOGS_KEY}, secret=${env.DISCOGS_SECRET}` } });
  if (up.status === 429) return reply({ error: 'busy' }, 429, origin, { 'Retry-After': up.headers.get('Retry-After') ?? '30' });
  if (up.status === 404) {
    const body = JSON.stringify({ error: 'not found' });
    if (cache) await cache.put(cacheKey, new Response(body, { status: 404, headers: { 'Cache-Control': `max-age=${MISS_TTL}` } }));
    return reply(body, 404, origin, edgeCache(MISS_TTL));
  }
  if (!up.ok) return reply({ error: 'discogs ' + up.status }, 502, origin);
  const body = JSON.stringify(r.slim(await up.json()));
  if (cache) await cache.put(cacheKey, new Response(body, { status: 200, headers: { 'Cache-Control': `max-age=${r.ttl}` } }));
  return reply(body, 200, origin, { 'X-Cache': 'miss', ...edgeCache(r.ttl) });
}

export default { fetch: (request, env) => handle(request, env) };
