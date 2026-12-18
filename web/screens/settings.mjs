// @bundle screens settings 42
/* The Settings sheet's structure (DESIGN-PLAN L5, owner's ask 2026-11-18: "refurbish the
 * settings area"). One list of sections, top to bottom, each collapsible, each with a
 * one-line status that shows when it is closed. This file is only the words and the
 * markup: web/app/shell.js holds which are open and paints them. Plain listener words;
 * nothing here names an internal state. */

/** Every section in order. `mod` is the screen module whose actions its controls use
 *  (the sheet finds them through the [data-uh] wrapper); `fixed` sections are markup in
 *  the page template, wired once, and only shown or hidden. */
export const SECTIONS = [
  // What most people open (REDESIGN-PLAN R5b, provisional): listening, what it wrote, how it looks, updates.
  { id: 'sources', title: 'Listening', mod: 'sources' },
  { id: 'history', title: 'History', mod: 'history' },
  { id: 'appearance', title: 'Appearance', fixed: true },
  { id: 'about', title: 'About & updates', fixed: true },
  // The rest is how the picks are made and what is kept: one "Advanced" line, closed until tapped.
  { id: 'engine', title: 'Your score & how it picks', mod: 'engine', advanced: true },
  { id: 'helpers', title: 'What’s helping your picks', mod: 'sources', advanced: true },
  { id: 'data', title: 'Your data', mod: 'sources', advanced: true },
  { id: 'requests', title: 'Spotify requests', advanced: true },
];

/** The "Advanced" line: a toggle for the advanced sections, with what is behind it while closed. */
export function advancedHeadHTML({ open = false } = {}) {
  const names = SECTIONS.filter(x => x.advanced).map(x => x.title).join(' · ');
  return `<button class="uhhead uhadvhead" type="button" id="uh-adv-h" data-uhadv aria-expanded="${!!open}" aria-controls="uhAdvBody">
      <span class="uht"><b>Advanced</b><span class="uhs">${names.replace(/&/g, '&amp;')}</span></span><span class="chev" aria-hidden="true"></span></button>`;
}

/** Section ids that open by default: the one people come for. */
export const OPEN_BY_DEFAULT = ['sources'];

const num = x => (Number.isFinite(x) ? Math.round(x).toLocaleString('en-GB') : '0');

/** A raw failure turned into something a listener can act on. Never shows a stack or a URL. */
export function plainProblem(raw) {
  const s = String(raw ?? '').replace(/https?:\/\/\S+/g, '').trim();
  if (!s) return '';
  if (/dynamically imported|failed to fetch|networkerror|load failed|net::|timed? ?out|no answer/i.test(s))
    return 'couldn’t download the listening model, so it will try again later';
  if (/memory|allocation|out of/i.test(s)) return 'this device ran out of memory';
  if (/wasm|webassembly|onnx|runtime/i.test(s)) return 'this browser couldn’t run the listening model';
  return s.slice(0, 80);
}

/** "Listening: on, heard 7,161 of 9,000": the closed line. */
export function listeningSummary({ on = false, state = null, reason = null, done = 0, total = 0, heard = 0, library = 0 } = {}) {
  if (!on) return 'Off';
  const h = heard ? `heard ${num(heard)}${library >= heard ? ` of ${num(library)}` : ''}` : 'nothing heard yet';
  if (state === 'running') return total ? `On, listening ${num(Math.min(done, total))} of ${num(total)} · ${h}` : `On, starting · ${h}`;
  if (reason === 'waiting for Wi-Fi') return `On, waiting for Wi-Fi · ${h}`;
  if (reason === 'offline') return `On, offline · ${h}`;
  return `On, ${h}`;
}

/** "Your score": the last Score run, or what it is waiting for. */
export function scoreSummary({ top1 = null, running = false } = {}) {
  if (running) return 'Scoring now…';
  if (Number.isFinite(top1)) return `Right first time on ${Math.round(top1 * 100)}% of what you filed`;
  return 'Not scored yet. It scores itself once you have filed enough';
}

export function dataSummary({ playlists = 0 } = {}) {
  return `Kept on this device${playlists ? ` · ${num(playlists)} playlists to back up` : ''}`;
}

/** "212 today · 40 saved": what this device asked Spotify for today. */
export function requestsSummary({ n = 0, saved = 0, limited = 0 } = {}) {
  if (!n && !saved) return 'None today';
  return `${num(n)} today${saved ? ` · ${num(saved)} saved` : ''}${limited ? ` · slowed ${num(limited)}×` : ''}`;
}

const KIND_WORDS = { 'me/tracks': 'Liked songs', 'playlists/items': 'Playlist tracks', 'me/playlists': 'Your playlists',
  'artists/albums': 'Release radar', 'albums/tracks': 'Release radar (track lists)', search: 'Searches',
  'me/player': 'Player', 'me/top': 'Top artists & tracks', me: 'Your account', 'me/library': 'Saving & liking',
  playlists: 'Playlist changes' };

/** The section's body: today's count by kind, and which Spotify app the page signs in with. */
export function requestsHTML({ n = 0, saved = 0, limited = 0, kinds = {} } = {}, { ownApp = false, esc = x => String(x ?? '') } = {}) {
  const rows = Object.entries(kinds).sort((a, b) => b[1] - a[1]).slice(0, 8)
    .map(([k, v]) => `<li><span>${esc(KIND_WORDS[k] ?? k)}</span><b>${num(v)}</b></li>`).join('');
  return `<p class="hint">Every account using ${ownApp ? 'your own Spotify app' : 'the shared Betterfy app'} spends from one Spotify request budget. Betterfy remembers answers so it asks less: ${num(saved)} request${saved === 1 ? '' : 's'} saved today.</p>
    ${rows ? `<ul class="reqlist">${rows}</ul>` : '<p class="hint">Nothing sent today yet.</p>'}
    ${limited ? `<p class="hint">Spotify asked Betterfy to slow down ${num(limited)} time${limited === 1 ? '' : 's'} today.</p>` : ''}`;
}

export function historySummary({ count = null } = {}) {
  return Number.isFinite(count) && count > 0
    ? `${num(count)} thing${count === 1 ? '' : 's'} Betterfy wrote to Spotify, each with undo`
    : 'Everything Betterfy wrote to Spotify, with undo';
}

const MODES = { dark: 'Nightshift', light: 'Daylight', system: 'System' };
export function appearanceSummary({ mode = 'dark', accent = null } = {}) {
  return `${MODES[mode] ?? MODES.dark}${accent ? ` · ${accent}` : ''}`;
}

export function aboutSummary({ build = '' } = {}) {
  return build && !String(build).startsWith('__') ? `Build ${build} · updates and library re-read` : 'Updates and library re-read';
}

/** Each section's closed line, from one plain snapshot of the page. */
export function sectionSummaries(s = {}) {
  return {
    engine: scoreSummary(s.score), sources: listeningSummary(s.listening), helpers: s.helpers ?? '',
    data: dataSummary(s.data), requests: requestsSummary(s.requests), history: historySummary(s.history),
    appearance: appearanceSummary(s.appearance), about: aboutSummary(s.about),
  };
}

/** One section's header (a button, aria-expanded) and, when open, its body. */
export function sectionHTML({ id, title, summary, open, body = '', mod = null, esc = x => String(x ?? '') }) {
  return `<div class="uh${open ? ' open' : ''}" data-uhsec="${esc(id)}">
    <button class="uhhead" type="button" id="uh-${esc(id)}-h" data-uhtoggle="${esc(id)}" aria-expanded="${!!open}" aria-controls="uh-${esc(id)}-b">
      <span class="uht"><b>${esc(title)}</b><span class="uhs">${esc(summary)}</span></span><span class="chev" aria-hidden="true"></span>
    </button>${open ? `<div class="uhbody" id="uh-${esc(id)}-b" role="region" aria-labelledby="uh-${esc(id)}-h"${mod ? ` data-uh="${esc(mod)}"` : ''}>${body}</div>` : ''}</div>`;
}
