/* File's classic glue: the screen is web/screens/inbox.mjs; gestures.js and the
 * keyboard handler below reach it through these. cmpTable stays here for Tidy. */
const FILE_GLUE = {
  track: () => SCREEN_MODS.inbox.inboxTrack(screenCtx('inbox')),
  toggle: id => SCREEN_MODS.inbox.toggleFileSel(screenCtx('inbox'), id),
};
const fileCurrent = (ids, opts) => SCREEN_MODS.inbox.fileCurrent(screenCtx('inbox'), ids, opts);
const inboxAct = a => SCREEN_MODS.inbox.inboxAct(screenCtx('inbox'), a);

// Keyboard parity for the swipe: the same walk through the four tabs, for
// anyone not using a touchscreen. It stops at Library (DESIGN-PLAN F4).
document.addEventListener('keydown', guard(async e => {
  if ($('#app').hidden || e.metaKey || e.ctrlKey || e.altKey) return;
  // Enter in Discover's "sounds like" box searches (WP-C3).
  if (e.key === 'Enter' && e.target.id === 'sndq') { e.preventDefault(); return clapSearch(e.target.value); }
  if (e.target.matches('input,select,textarea')) return;
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  const at = TABS.indexOf(view);
  if (at < 0) return;
  const next = TABS[at + (e.key === 'ArrowRight' ? 1 : -1)];
  if (!next) return;
  go(next);
}));

document.addEventListener('keydown', e => {
  if (view !== 'inbox' || e.target.matches('input,select,textarea')) return;
  // Enter or Space on the sound-label question answers it, never files the card (U3).
  if (e.target.closest?.('#labelAsk')) return;
  const t = FILE_GLUE.track(); if (!t) return;
  if (['1','2','3'].includes(e.key)) { const s = filePicks(t)[+e.key-1]; if (s) FILE_GLUE.toggle(s.id); }
  if (e.key === 'Enter' && (S.fileSel.size || filePicks(t)[0])) fire(fileCurrent(S.fileSel.size ? [...S.fileSel] : filePicks(t)[0].id));
  if (e.key.toLowerCase()==='p') inboxAct('play');
  if (e.key.toLowerCase()==='s') inboxAct('skip');
  // Remove from Liked asks twice, by key as by tap (DESIGN-PLAN M2).
  if (e.key.toLowerCase()==='u') fire(SCREEN_MODS.inbox.actions.unlikekey(screenCtx('inbox')));
});

/** A repeat's versions side by side (lighter Tidy, 2026-12-18): Length and Album always, Release and Date only
 *  when they differ, and no ISRC column (the row's own line says when only the recording id differs). */
function cmpTable(o) {
  const d = f => new Set(o.map(x=>x[f])).size > 1;
  const cols = [['Length', x => esc(x.dur), 'mono', d('dur')],
    ...(d('albumType') ? [['Release', x => esc(x.albumType??'—'), '', true]] : []),
    ...(d('released') ? [['Date', x => esc((x.released??'').slice(0,10)), 'mono', true]] : []),
    ['Album', x => esc(x.album), '', false]];
  return `<table class="cmp"><thead><tr>${cols.map(c=>`<th>${c[0]}</th>`).join('')}</tr></thead><tbody>
    ${o.map(x=>`<tr>${cols.map(([,v,cls,diff])=>`<td class="${[cls, diff?'differs':''].filter(Boolean).join(' ')}">${v(x)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
}

