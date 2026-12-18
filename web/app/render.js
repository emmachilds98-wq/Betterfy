// File is the home tab: the `home` module composes the status strip, the File
// deck (the `inbox` module) and Up next. Library is the `lists` module; New
// playlists and Shuffle open from it and carry a way back (libBack, app/shell.js).
/** The screen last drawn into #main, or null when the next draw must replace it whole. */
let paintedView = null;
// Engine is a section of the Settings sheet (app/shell.js), not a screen here.
const VIEWS = { inbox:screenView('home'), tidy:screenView('tidy'), discover:screenView('discover'),
                lists:screenView('lists'),
                new:() => libBack('new') + screenView('new')(),
                shuffle:() => libBack('shuffle') + screenView('shuffle')(),
                top:() => libBack('top') + screenView('top')(),
                vinyl:() => libBack('vinyl') + screenView('vinyl')() };
/**
 * Re-draw the current screen. `dir` is only passed when the screen changed:
 * +1 came from a swipe or tap moving forwards, -1 backwards, and the new
 * content slides in from that side. Re-rendering in place after an action
 * (filing a track, undoing) passes nothing and so doesn't animate.
 */
function render(dir) {
  const root = document.documentElement.style;
  const hue = VHUE[view];
  root.setProperty('--view', `var(--${hue})`);
  // Mixed rather than looked up: the fixed screen hues have no -soft twin, and
  // a wash of the hue over the surface is what -soft always meant anyway.
  root.setProperty('--view-soft', `color-mix(in srgb, var(--${hue}) 14%, var(--surface))`);
  root.setProperty('--view-ink', `var(--${hue}-ink)`);

  const main = $('#main');
  main.dataset.view = view;
  // The screen already showing, redrawn in place (a click, a store repaint):
  // patch() keeps the focused input, its caret and scroll, and slides rows
  // that moved (A5, UI-G). A screen change or a sync (stage() forgets what was
  // painted) is a full replace.
  const html = VIEWS[view]();
  if (dir === undefined && paintedView === view && typeof patch === 'function') patch(main, html);
  else main.innerHTML = html;
  paintedView = view;
  for (const m of actScreens(view)) SCREEN_MODS[m]?.mount?.(screenCtx(m));

  $('#mtitle').textContent = VTITLE[view] ?? '';
  // A sidebar sub-entry (Top songs, On vinyl…) lights itself; Library then stays lit only on a phone's tab bar.
  const subOn = !!document.querySelector(`.nav.sub[data-v="${view}"]`);
  document.querySelectorAll('.nav').forEach(n => {
    const on = n.classList.contains('sub') ? n.dataset.v === view : n.dataset.v === tabOf(view);
    n.setAttribute('aria-current', String(on));
    if (!n.classList.contains('sub')) { n.setAttribute('aria-selected', String(on)); n.classList.toggle('subon', on && subOn); }
  });
  // The Settings sheet's sections repaint with the page they sit on.
  underHoodRefresh();
  plSheetPaint();

  const counts = { inbox:R.backlog.length, tidy:tidyTodo(), new:ideasTodo(), lists:LIB.playlists.length };
  document.querySelectorAll('[data-count]').forEach(el => {
    const n = counts[el.dataset.count] ?? 0;
    // On the tab bar this rides the icon, so it has to stay narrow.
    el.textContent = !n ? '' : n > 999 ? '999+' : String(n);
  });

  bindSwipeCard();

  const seek = $('#seek');
  if (seek) {
    seek.oninput = () => { PLAYER.scrub = true; $('#pTime').textContent = mmss(+seek.value); };
    seek.onchange = guard(async ev => { const to = +ev.target.value; PLAYER.scrub = false; await playerSeek(to); });
    playerRun();
  } else playerStop();
}

/* The tab badges and the home header count the same things as the screens
 * they open (DESIGN-PLAN F4): Tidy's is its "Wrong place" (by tags and by
 * sound) plus "Repeats", the two parts of its switch that are work (Cross-filed is usually deliberate);
 * Library's is its "Suggested playlists" (what "See all N" opens). */
function tidyTodo() {
  const tidy = typeof SCREEN_MODS !== 'undefined' ? SCREEN_MODS.tidy : null;
  let wrong = R.misfiled.length;
  try { if (tidy?.misfileRows) { const m = tidy.misfileRows(screenCtx('tidy')); wrong = m.tag.length + m.sound.length; } }
  catch { /* the plain count */ }
  return wrong + R.within.length;
}
function ideasTodo() {
  const lists = typeof SCREEN_MODS !== 'undefined' ? SCREEN_MODS.lists : null;
  try { if (lists?.suggestionsOf) return lists.suggestionsOf(typeof GAPS === 'undefined' ? null : GAPS, R).length; } catch { /* below */ }
  return R.clusters.length;
}

/** Move to another screen: animates in the direction of travel and starts at the top. */
function go(v) {
  // Screens that moved: Home became File; Sources, Engine and History became
  // sections of the Settings sheet. Anything still asking for them lands there.
  if (LEGACY_VIEWS[v]) {
    const to = LEGACY_VIEWS[v];
    return to.section ? openUnderHood(to.section) : go(to.view);
  }
  // A tap on a tab or card takes you out of the sheet.
  if (settingsOpen()) openSettings(false);
  closePlSheet();
  if (v === view) return render();
  const dir = VORDER.indexOf(v) >= VORDER.indexOf(view) ? 1 : -1;
  view = v;
  // The redraw runs inside a View Transition where there is one (motion.js).
  swapScreen(dir, () => { render(dir); window.scrollTo(0, 0); });
  routeNote();
}

