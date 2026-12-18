// Playlist descriptions written from what is in a playlist (review round 2):
// the pure sentence, the sheet's Description section, and the History step
// that sets it in Spotify and undoes it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as D from '../core/playlists/describe.mjs';
import * as LISTS from '../web/screens/lists.mjs';
import * as HISTORY from '../web/screens/history.mjs';

const esc = s => String(s ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const BUNDLE = readFileSync(new URL('../docs/index.html', import.meta.url), 'utf8');

const facts = (o = {}) => ({ n: 48, tagged: 40, genres: [{ concept: 'hip-hop', share: 0.9 }], parents: [], mood: null, decade: null, ...o });

test('descriptionFor: says the main genre, the decade, the feel and tempo, and the count', () => {
  assert.equal(D.descriptionFor(facts({ decade: { start: 1990, share: 0.8 } })).text, 'Hip-Hop from the 1990s. 48 tracks.');
  const mostly = D.descriptionFor(facts({ genres: [{ concept: 'hip-hop', share: 0.6 }, { concept: 'jazz', share: 0.1 }],
    mood: { concept: 'relaxed', share: 0.7 } }), { bpm: [88, 94] });
  assert.equal(mostly.text, 'Mostly Hip-Hop. Chill, 88–94 BPM. 48 tracks.');
  assert.match(mostly.why, /60% Hip-Hop/);
  const both = D.descriptionFor(facts({ decade: { start: 2010, share: 0.7 }, mood: { concept: 'relaxed', share: 0.7 } }));
  assert.equal(both.text, 'Hip-Hop from the 2010s. Chill. 48 tracks.', 'a decade and a mood can both be said');
  assert.equal(D.descriptionFor(facts({ n: 1 })).text, 'Hip-Hop. 1 track.');
});

test('descriptionFor: nothing when too little is tagged or heard; never past Spotify\'s 300 characters', () => {
  assert.equal(D.descriptionFor(facts({ tagged: 2 })), null);
  assert.equal(D.descriptionFor(facts({ tagged: 0, genres: [] }), { styles: [] }), null);
  const heard = D.descriptionFor(facts({ tagged: 0, genres: [] }), { styles: [['Dub Techno', 0.6]] });
  assert.equal(heard.text, 'Sounds like Dub Techno. 48 tracks.');
  for (const f of [facts(), facts({ n: 123456 })]) assert.ok(D.descriptionFor(f).text.length <= D.DESCRIPTION_MAX);
});

function tracks(prefix, k, year) {
  return Array.from({ length: k }, (_, i) => ({ id: `${prefix}${i}`, released: year ? `${year}-01-01` : undefined,
    artists: [{ id: `${prefix}a${i % 3}` }] }));
}
const TAGS = { hha0: [['hip-hop', 100]], hha1: [['hip-hop', 100]], hha2: [['hip-hop', 100]] };
function ctx(extra = {}) {
  return { LIB: { captured_at: 't1', playlists: [{ id: 'p1', name: 'My Playlist #4', tracks: tracks('hh', 12, 1996) },
      { id: 'all', name: 'All Songs', tracks: tracks('hh', 12) }] },
    CFG: {}, esc, TAGS: Object.fromEntries(Object.entries(TAGS).map(([k, v]) => [k, { tags: v }])),
    BetterfyDescribe: D, isMirrorPlaylist: p => p.id === 'all', LISTS_SOUND: { profile: () => null },
    LS: { getItem: () => null, setItem() {} }, render() {}, toast() {}, ...extra };
}

test('the sheet: a Description field filled from what is in it, and Set description writes what the field says', async () => {
  const set = [], toasts = [];
  const c = ctx({ describePlaylist: async (id, text) => { set.push([id, text]); return 'at1'; }, toast: (m, undo) => toasts.push([m, !!undo]) });
  const html = LISTS.descSheetHTML(c, 'p1', c.LIB.playlists[0]);
  assert.match(html, /<h3>Description<\/h3>/);
  assert.match(html, /<textarea id="pldesc-in"[^>]*maxlength="300"[^>]*>Hip-Hop from the 1990s\. 12 tracks\.<\/textarea>/);
  assert.match(html, /data-act="ldescribe" data-pl="p1">Set description</);
  assert.equal(LISTS.descSheetHTML(c, 'all', c.LIB.playlists[1]), '', 'not on a mirror playlist');
  c.$ = q => ({ '#pldesc-in': { value: '  Old-school boom bap.  ' } })[q];
  await LISTS.actions.ldescribe(c, { dataset: { pl: 'p1' } });
  assert.deepEqual(set, [['p1', 'Old-school boom bap.']]);
  assert.deepEqual(toasts.at(-1), ['Description set in Spotify.', true], 'with an Undo');
  c.$ = q => ({ '#pldesc-in': { value: '   ' } })[q];
  await LISTS.actions.ldescribe(c, { dataset: { pl: 'p1' } });
  assert.equal(set.length, 1, 'an empty field writes nothing');
});

const LOG_CODE = (() => {
  const i = BUNDLE.indexOf('/* ---------- action log: every library change, reversible'), j = BUNDLE.indexOf('async function playlistEntries(', i);
  assert.ok(i > 0 && j > i, 'action log not found: rebuild with node build-web.mjs');
  return BUNDLE.slice(i, j);
})();

test('describePlaylist: reads the old description, PUTs the new one, logs it, and Undo puts the old one back', async () => {
  const calls = [], db = new Map();
  const sb = {
    LIB: { playlists: [{ id: 'p1', name: 'Sunday', tracks: [] }] }, CFG: {},
    sp: async (url, o = {}) => {
      calls.push([url, o.method ?? 'GET', o.body ? JSON.parse(o.body) : null]);
      return o.method ? null : { description: 'mine, from 2019' };
    },
    idb: { get: async k => db.get(k), set: async (k, v) => { db.set(k, v); } },
  };
  vm.createContext(sb);
  vm.runInContext(LOG_CODE + ';globalThis.api = { describePlaylist, undoAction, getLog };', sb);
  const at = await sb.api.describePlaylist('p1', ' Mostly   Soul. 40 tracks. ');
  assert.deepEqual(calls[0], ['/playlists/p1?fields=description', 'GET', null]);
  assert.deepEqual(calls[1], ['/playlists/p1', 'PUT', { description: 'Mostly Soul. 40 tracks.' }]);
  const [e] = await sb.api.getLog();
  assert.equal(e.op, 'describe');
  assert.equal(e.from, 'mine, from 2019');
  assert.equal(await sb.api.describePlaylist('p1', 'mine, from 2019'), null, 'same text: nothing written');
  await assert.rejects(sb.api.describePlaylist('p1', '  '), /needs some words/);
  await sb.api.undoAction(at);
  assert.deepEqual(calls.at(-1), ['/playlists/p1', 'PUT', { description: 'mine, from 2019' }]);
  const html = HISTORY.view({ S: { history: await sb.api.getLog() }, esc,
    isUndone: (x, log) => !!x.undoneAt || log.some(u => u.op === 'undo' && u.of === x.at), emptyState: () => '' });
  assert.match(html, /Described <span class="sub">Sunday: Mostly Soul\. 40 tracks\.<\/span>/);
  assert.ok(!/0 track\(s\)/.test(html.split('Described')[1].split('</div></div>')[0]), 'no track count');
});
