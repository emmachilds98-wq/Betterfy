# Redesign plan: "Calm" (2026-12-18)

The owner's words, 2026-12-18: the app looks "very bulky and full of text plus not intuitive", then
"do a large redesign and upgrade in order to improve". Every call below is **provisional**,
made while the owner is away, and each package can be reverted on its own.

This plan builds on [DESIGN-PLAN.md](DESIGN-PLAN.md) (L0–L8, all merged). It doesn't replace it.

## What made it feel heavy

Seen in `npm run shots` at desktop (1280) and phone (390) widths, dark and light:

1. **Everything is a box.** Cards, picks, Up next tiles, suggestion rows and buttons each had a border,
   a large radius (22–28px) and often a drop shadow, so a screen read as a stack of containers.
2. **Too many words before the content.** Each screen opened with a title, a coloured bar, a lede, an
   info button and often a second explanation. Library stacked up to five suggestion sections
   above the playlists themselves.
3. **A top bar that did three jobs.** Pills for the four screens, the listening meter and a floating
   gear competed in one row. The page title then said the screen's name a second time.
4. **Typewriter small print.** Dates, counters and pick reasons in mono capitals (`LIKED 2024-05-01`,
   `1 OF 8`) looked like debug output.
5. **Duplicate ways to do one thing.** Discover's card offered Back, Not for me, Like, Open and a
   playlist menu in one row, plus the same picks again in the list beside it.

## Principles

- **Content first.** Your music (the track, your playlists) is the first thing on every screen.
  Suggestions and explanations sit one tap away.
- **One surface per idea.** Group rows on one surface, not one box per row. Borders only where
  they separate.
- **Say it once, in plain words.** No sentence that repeats a heading, a button or the screen's
  name. Detail goes behind ⓘ or ⋯.
- **Familiar layout.** On a desktop: a sidebar like any music app, with Settings at its foot.
  On a phone: the bottom tab bar, as now.

## Packages

| # | What | State |
|---|---|---|
| R0 | Trims: Library suggestions folded into one line, Discover card's extra buttons under ⋯, shorter help text, compact Up next on a phone, fewer Tidy columns | PR #226 |
| R1 | Foundation: tighter radii, flatter cards, quieter titles and ledes, rectangular buttons (`web/styles/95-calm.css`) | PR #226 |
| R2 | Shell: a desktop sidebar from the same `<aside>`, with listening and Settings at its foot | PR #226 |
| R3 | File and Discover cards: no repeated question heading, small print in the body face, picks and Up next as quiet rows | PR #226 |
| R4 | Library, Tidy, New playlists: rows without the coloured stripe or shaded explanation pills; sidebar listening line in the body face | PR #226 |
| R4b | One header row per screen on a desktop (title beside its switch or links); zero counts hidden in switches | PR #227 |
| R5 | Settings as grouped lists instead of one box per section | PR #226 |
| R5b | Settings: Listening, History, Appearance, About first; score, helpers, data and requests behind one "Advanced" line | PR #228 |
| R6 | Fold `95-calm.css` back into the partials it overrides, once the owner keeps the look | after review |

R1–R3 are CSS only, in one late partial, so the whole look can be judged or reverted as one piece. R4 and R5 change
markup and come with their own test updates.

## How to check

`npm run shots` (desktop, phone, wide; dark and light), and compare with the "before" set in the project files
(`audio-upgrade/shots/lighter/`). `npm test` must stay green. The browser specs that click through
screens (`npm run e2e`) use selectors, not positions, so the sidebar doesn't move them.
