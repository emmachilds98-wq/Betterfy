// Top songs (web/screens/top.mjs): your own ranking, grouped by your genre playlists.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as Top from '../web/screens/top.mjs';

const A = (id, name = id) => ({ id, name });
const T = (id, name, artist, extra = {}) => ({ id, name, artists: [artist], ...extra });
const dnb = A('a1', 'Roller One'), house = A('a2', 'House Two'), both = A('a3', 'Both Three'), stranger = A('a9', 'Stranger');

const playlists = [
  { id: 'pD', name: 'Rollers', tracks: [T('t1', 'Deep', dnb), T('t2', 'Deeper', dnb), T('f1', 'Filler A', dnb), T('f2', 'Filler B', both)] },
  { id: 'pH', name: 'House', tracks: [T('t3', 'Groove', house), T('t1', 'Deep', dnb), T('h2', 'Groove 2', house)] },
  { id: 'pM', name: 'Gym', tracks: [T('t4', 'Lift', both)] },            // a mood playlist, not a genre
  { id: 'pAll', name: 'All Songs', tracks: [T('t5', 'Anything', both)] },
];
const genre = id => id === 'pD' || id === 'pH';
const isMirror = p => p.name === 'All Songs';
const idx = Top.genreIndex({ playlists, genre, isMirror });

test('genre index uses only genre playlists, never moods or the mirror', () => {
  assert.deepEqual([...idx.names].sort(), ['House', 'Rollers']);
  assert.equal(idx.byKey.get('t4'), undefined);
  assert.equal(idx.byKey.get('t5'), undefined);
  assert.deepEqual([...idx.byKey.get('t1')].sort(), ['House', 'Rollers']);
});

test('a filed song takes the genre playlists it is in', () => {
  assert.deepEqual(Top.genresOf(T('t1', 'Deep', dnb), idx), [{ name: 'Rollers', how: 'filed' }, { name: 'House', how: 'filed' }]);
});

test('the same recording under another id still matches, by ISRC and by artist and title', () => {
  const pls = [{ id: 'pD', name: 'Rollers', tracks: [T('x1', 'Deep (2019 Remaster)', dnb, { isrc: 'gb123' })] }];
  const i2 = Top.genreIndex({ playlists: pls, genre: () => true });
  assert.equal(Top.genresOf(T('other', 'Different', stranger, { isrc: 'GB123' }), i2)[0].name, 'Rollers');
  assert.equal(Top.genresOf(T('relinked', 'Deep', dnb), i2)[0].name, 'Rollers');
});

test('an unfiled song: File\'s pick first, then where its artist is filed, else nothing', () => {
  const picks = new Map([['n1', [{ name: 'House', score: 0.7 }]], ['n2', [{ name: 'House', score: 0.1 }]]]);
  assert.deepEqual(Top.genresOf(T('n1', 'New', dnb), idx, picks), [{ name: 'House', how: 'pick' }]);
  // A weak pick is not trusted; the artist's own filing is.
  assert.deepEqual(Top.genresOf(T('n2', 'New', dnb), idx, picks), [{ name: 'Rollers', how: 'artist' }]);
  assert.deepEqual(Top.genresOf(T('n3', 'New', stranger), idx, picks), []);
  // A pick on a mood playlist is no genre.
  assert.deepEqual(Top.genresOf(T('n4', 'New', stranger), idx, new Map([['n4', [{ name: 'Gym', score: 0.9 }]]])), []);
});

test('rankByGenre keeps your order, counts genres and the unsorted', () => {
  const top = [T('t3', 'Groove', house), T('t1', 'Deep', dnb), T('n3', 'New', stranger), T('t3', 'Groove', house), T('t2', 'Deeper', dnb)];
  const r = Top.rankByGenre(top, idx);
  assert.deepEqual(r.rows.map(x => [x.t.id, x.rank]), [['t3', 1], ['t1', 2], ['n3', 3], ['t2', 4]]);
  assert.deepEqual(r.genres, [{ name: 'House', n: 2 }, { name: 'Rollers', n: 2 }]);
  assert.equal(r.unsorted, 1);
});

test('topInGenre: your ranked songs in the genre, in order, capped at 20', () => {
  const many = Array.from({ length: 30 }, (_, i) => T('r' + i, 'Song ' + i, dnb));
  const pls = [{ id: 'pD', name: 'Rollers', tracks: many }];
  const i2 = Top.genreIndex({ playlists: pls, genre: () => true });
  const r = Top.rankByGenre(many, i2);
  const out = Top.topInGenre(r, i2, 'Rollers');
  assert.equal(out.length, 20);
  assert.deepEqual(out.slice(0, 3).map(x => x.t.id), ['r0', 'r1', 'r2']);
  assert.equal(Top.topInGenre(r, i2, null).length, 20);
});

test('a short genre is topped up from artists you play most, marked, with no repeats', () => {
  const r = Top.rankByGenre([T('t1', 'Deep', dnb)], idx);
  const weights = new Map([['Both Three', 5], ['Roller One', 2]]);
  const out = Top.topInGenre(r, idx, 'Rollers', { weights });
  assert.deepEqual(out.map(x => [x.t.id, !!x.fill]), [['t1', false], ['f2', true], ['t2', true], ['f1', true]]);
  // Without listening weights nothing is invented.
  assert.equal(Top.topInGenre(r, idx, 'Rollers').length, 1);
});

test('the Not sorted list is the songs with no genre', () => {
  const r = Top.rankByGenre([T('t1', 'Deep', dnb), T('n3', 'New', stranger)], idx);
  assert.deepEqual(Top.topInGenre(r, idx, '').map(x => x.t.id), ['n3']);
});

test('play counts: the device diary first, then Last.fm by artist and title', () => {
  const lfm = Top.lfmPlays([{ name: 'Deep - 2019 Remaster', playcount: '41', artist: { name: 'Roller One' } },
                            { name: 'Groove (feat. Someone)', playcount: '7', artist: { '#text': 'House Two' } }]);
  assert.deepEqual(Top.playsOf(T('t1', 'Deep', dnb), { lfm }), { n: 41, from: 'lastfm' });
  assert.deepEqual(Top.playsOf(T('t3', 'Groove', house), { lfm }), { n: 7, from: 'lastfm' });
  assert.deepEqual(Top.playsOf(T('t1', 'Deep', dnb), { diary: new Map([['t1', 12]]), lfm }), { n: 12, from: 'diary' });
  assert.equal(Top.playsOf(T('t2', 'Deeper', dnb), { lfm }), null);
  assert.equal(Top.playsOf(T('t2', 'Deeper', dnb), {}), null);
});

const esc = s => String(s ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const ctx = (over = {}) => {
  const S = {}, LS = new Map();
  return {
    S, esc, $: () => null, LS: { getItem: k => LS.get(k) ?? null, setItem: (k, v) => LS.set(k, v), removeItem: k => LS.delete(k) },
    TOP: { data: { short_term: [T('t3', 'Groove', house), T('t1', 'Deep', dnb), T('n3', 'New <b>', stranger)], medium_term: [], long_term: [] } },
    emptyState: (t, b, o = {}) => `<div class="empty">${t}: ${b}${o.acts ?? ""}</div>`, thumbHTML: () => '', toast() {}, render() {},
    topEnsure() {}, topIndex: () => idx, topPicks: () => new Map(), topWeights: () => null, diaryCounts: () => new Map(),
    ...over,
  };
};

test('view: every song with its genre, chips with counts, escaped names', () => {
  const html = Top.view(ctx());
  assert.match(html, /<h1>Top songs<\/h1>/);
  assert.match(html, /data-act="topgenre" data-all="1" aria-pressed="true">All <span class="n">3<\/span>/);
  assert.match(html, /data-genre="House" aria-pressed="false">House <span class="n">2<\/span>/);
  assert.match(html, /data-genre="" aria-pressed="false">Not sorted <span class="n">1<\/span>/);
  assert.match(html, /New &lt;b&gt;/);
  assert.doesNotMatch(html, /New <b>/);
  assert.doesNotMatch(html, /Make a playlist/);
});

test('view: picking a genre shows its top songs and offers a playlist', () => {
  const c = ctx(); c.S.topGenre = 'House';
  const html = Top.view(c);
  assert.match(html, /Top 2 in House/);
  assert.match(html, /data-act="topmake" data-genre="House"/);
  assert.doesNotMatch(html, /New &lt;b&gt;/);
});

test('view: loading, error and empty windows say so', () => {
  assert.match(Top.view(ctx({ TOP: { data: null } })), /Reading your top songs/);
  assert.match(Top.view(ctx({ TOP: { data: null, err: 'nope' } })), /data-act="topretry"/);
  const c = ctx(); c.S.topRange = 'long_term';
  assert.match(Top.view(c), /No top songs yet/);
});

test('view: play counts appear only where they exist', () => {
  assert.doesNotMatch(Top.view(ctx()), /tp-plays/);
  assert.match(Top.view(ctx({ diaryCounts: () => new Map([['t1', 9]]) })), /9 plays/);
});

test('actions: window and genre switch the view state', () => {
  const c = ctx();
  Top.actions.toprange(c, { dataset: { range: 'medium_term' } });
  assert.equal(c.S.topRange, 'medium_term');
  Top.actions.topgenre(c, { dataset: { genre: 'Rollers' } });
  assert.equal(c.S.topGenre, 'Rollers');
  Top.actions.topgenre(c, { dataset: { all: '1' } });
  assert.equal(c.S.topGenre, null);
});

test('actions: Make a playlist writes the shown list through gapsCreate', async () => {
  let made = null;
  const c = ctx({ gapsCreate: async (name, ids) => { made = { name, ids }; } });
  await Top.actions.topmake(c, { dataset: { genre: 'House' }, disabled: false });
  assert.deepEqual(made, { name: 'Top House · 4 weeks', ids: ['t3', 't1'] });
});

test('the page wires Top songs in: a screen, a ctx, a Library link and a declared cache key', () => {
  const html = readFileSync(new URL('../docs/index.html', import.meta.url), 'utf8');
  assert.match(html, /SCREEN_CTX\.top = \(\) =>/);
  assert.match(html, /top:\(\) => libBack\('top'\)/);
  assert.match(html, /data-go="top"/);
  assert.match(html, /\/me\/top\/tracks\?limit=50&offset=\$\{offset\}/);
});
