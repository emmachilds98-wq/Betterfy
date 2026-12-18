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

/* ---------- plays from the Spotify data download, and Top podcasts ---------- */
const DAY = 864e5;

test('export plays: by id and by artist and title, 30 seconds makes a play, minutes count everything', () => {
  const m = Top.exportSongPlays([
    { k: 't', id: 't1', name: 'Deep', by: 'Roller One', ms: 200000 },
    { k: 't', id: null, name: 'Deep (2019 Remaster)', by: 'Roller One', ms: 10000 },
    { k: 'e', id: 'e1', name: 'Ep', by: 'Show', ms: 999999 },
  ]);
  assert.deepEqual(m.get('t1'), { n: 1, ms: 200000 });
  const p = Top.playsOf(T('other-id', 'Deep', dnb), { exp: m });
  assert.deepEqual(p, { n: 1, ms: 210000, from: 'export' });
  // the diary's later plays add on; a song the download never saw falls back to the diary
  assert.equal(Top.playsOf(T('t1', 'Deep', dnb), { exp: m, diary: new Map([['t1', 2]]) }).n, 3);
  assert.deepEqual(Top.playsOf(T('t9', 'New', stranger), { exp: m, diary: new Map([['t9', 4]]) }), { n: 4, from: 'diary' });
});

test('fmtMinutes reads like a person wrote it', () => {
  assert.equal(Top.fmtMinutes(42 * 60000), '42 min');
  assert.equal(Top.fmtMinutes(120 * 60000), '2 h');
  assert.equal(Top.fmtMinutes(580 * 60000), '9 h 40 min');
  assert.equal(Top.fmtMinutes(312 * 3600000 + 60000), '312 h');
});

test('podcast minutes: finished episodes count whole, the rest as far as you got', () => {
  assert.equal(Top.heardMs({ duration_ms: 3600000, resume_point: { fully_played: true, resume_position_ms: 0 } }), 3600000);
  assert.equal(Top.heardMs({ duration_ms: 3600000, resume_point: { fully_played: false, resume_position_ms: 600000 } }), 600000);
  assert.equal(Top.heardMs({ duration_ms: 3600000 }), 0);
  assert.equal(Top.releaseMs('2026-03-04'), Date.UTC(2026, 2, 4));
  assert.equal(Top.releaseMs('2026'), Date.UTC(2026, 0, 1));
  assert.ok(Number.isNaN(Top.releaseMs('soon')));
});

const now = Date.UTC(2026, 11, 18);
const shows = [
  { id: 's1', name: 'Talk Show', by: 'Studio', art: null, eps: [
    { id: 'e1', at: now - 10 * DAY, dur: 3600000, heard: 3600000 },
    { id: 'e2', at: now - 400 * DAY, dur: 3600000, heard: 3600000 } ] },
  { id: 's2', name: 'News <Daily>', by: 'Paper', art: null, eps: [
    { id: 'e3', at: now - 5 * DAY, dur: 1200000, heard: 1200000 },
    { id: 'e4', at: now - 6 * DAY, dur: 1200000, heard: 300000 } ] },
];

test('podcasts from the download: exact minutes by show, cover from the shows you follow', () => {
  const r = Top.rankPodcastsFromStreams([
    { k: 'e', id: 'x1', name: 'A', by: 'Unfollowed Pod', ms: 9e6 },
    { k: 'e', id: 'x2', name: 'B', by: 'talk show', ms: 1e6 },
    { k: 'e', id: 'x2', name: 'B', by: 'Talk Show', ms: 20000 },
    { k: 't', id: 't1', name: 'Deep', by: 'Roller One', ms: 9e9 },
  ], shows);
  assert.deepEqual(r.map(x => [x.show.name, x.show.id, x.ms, x.eps, x.plays]), [['Unfollowed Pod', null, 9e6, 1, 1], ['Talk Show', 's1', 1020000, 1, 1]]);
});

const ranked = [{ show: { id: 's1', name: 'Talk Show', by: 'Studio', art: null }, ms: 3600000, eps: 1 },
  { show: { id: 's2', name: 'News <Daily>', by: 'Paper', art: null }, ms: 1500000, eps: 2 }];
const podCtx = (over = {}) => ctx({ POD: { log: { first: now - 30 * DAY } }, podScope: () => true, podEnsure() {}, podRank: () => ranked, now: () => now, ...over });

test('view: podcasts list shows by minutes, escaped, with the source said', () => {
  const c = podCtx(); c.S.topKind = 'podcasts';
  const html = Top.view(c);
  assert.match(html, /<h1>Top podcasts<\/h1>/);
  assert.match(html, /data-range="long_term" aria-pressed="true"/);          // a year by default
  assert.match(html, /Your top 2 podcasts/);
  assert.match(html, /News &lt;Daily&gt;/);
  assert.match(html, /1 h<\/span>[\s\S]*25 min<\/span>/);
  assert.match(html, /open\.spotify\.com\/show\/s1/);
  assert.match(html, /Counted by the day you listened since/);
  assert.match(html, /id="topStreamsFile"/);
});

test('view: podcasts ask for the permission, say loading, and prefer the download', () => {
  const c1 = podCtx({ podScope: () => false }); c1.S.topKind = 'podcasts';
  assert.match(Top.view(c1), /data-act="topreauth"/);
  const c2 = podCtx({ POD: { log: { first: 0 } } }); c2.S.topKind = 'podcasts';
  assert.match(Top.view(c2), /Reading your podcasts/);
  const c3 = podCtx({ podScope: () => false, streamsSince: () => [{ k: 'e', id: 'x', name: 'A', by: 'Talk Show', ms: 7200000 }] });
  c3.S.topKind = 'podcasts';
  const h3 = Top.view(c3);
  assert.doesNotMatch(h3, /topreauth/);
  assert.match(h3, /Exact minutes from your Spotify data/);
  assert.match(h3, /2 h<\/span>/);
});

test('diary plays are projected to the window once it has counted a week, marked about', () => {
  assert.equal(Top.diaryScale(now - 3 * DAY, 28, now), 1);
  assert.equal(Top.diaryScale(now - 40 * DAY, 28, now), 1);
  assert.equal(Top.diaryScale(now - 14 * DAY, 28, now), 2);
  assert.deepEqual(Top.playsOf(T('t1', 'Deep', dnb), { diary: new Map([['t1', 3]]), scale: 2 }), { n: 6, counted: 3, est: true, from: 'diary' });
  const html = Top.view(ctx({ now: () => now, diaryCounts: () => new Map([['t1', 3]]), diaryCover: () => ({ since: now - 14 * DAY }) }));
  assert.match(html, /about 6 plays/);
  assert.match(html, /3 counted on this device since/);
});

test('view: songs use the download for plays and minutes, and drop Last.fm then', () => {
  const rows = [{ k: 't', id: 't1', name: 'Deep', by: 'Roller One', ms: 200000 }, { k: 't', id: 't1', name: 'Deep', by: 'Roller One', ms: 100000 }];
  const html = Top.view(ctx({ streamsSince: () => rows, streamsInfo: () => ({ songs: 2, episodes: 0, newest: now, oldest: now }) }));
  assert.match(html, /2 plays · 5 min/);
  assert.doesNotMatch(html, /topLfmUser/);
  assert.match(Top.view(ctx()), /No play counts yet/);
});

test('actions: songs and podcasts switch', () => {
  const c = podCtx();
  Top.actions.topkind(c, { dataset: { kind: 'podcasts' } });
  assert.equal(c.S.topKind, 'podcasts');
  Top.actions.topkind(c, { dataset: { kind: 'nonsense' } });
  assert.equal(c.S.topKind, 'songs');
});
