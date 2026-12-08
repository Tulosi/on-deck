# UX, design & flow review: Stats page — 2026-11-29

> **Status (Dec 8, 2026):** Done. The Stats page is committed, and both rounds of findings are fixed (sections 4 and 5).

A review of the new Stats page (`src/pages/Stats.tsx`, not yet committed), run with the same bundle as
[UX-REVIEW-6.md](UX-REVIEW-6.md).

**How it was done**
- **Build checks:**
  - typecheck: passes;
  - production build: passes (Stats is its own 516 KB chunk, 144 KB gzipped, almost all Recharts, loaded only on /stats);
  - Deno check of the changed `availability` and `daily` functions: passes.
- **Impeccable critique:**
  - A: a Nielsen design review by a separate reviewer;
  - B: the detector on the source, and on the live page at desktop and 390×844.
- **Browser probe** at 390px and desktop, dark and light. It checked overflow, tap targets, unnamed controls, text contrast, chart-mark contrast and focus rings.
- **Code lenses:** Web Interface Guidelines, React best practices, Emil, Taste, Unslop and UI/UX Pro Max, applied to Stats.tsx and the data it reads.
- **Limits:**
  - Only the sample library was used: 1 finished title and no add dates. Your real history wasn't seen.
  - There was no screen-reader pass.

## 1. Scores

| Lens | Result |
|---|---|
| Impeccable: Nielsen | **27 / 40**. Lowest: consistency 2, recognition 2, error recovery 2. |
| Impeccable: detector | **0** in source, **0** live at both widths. |
| Probe | No overflow. No phone tap targets under 44px. No unnamed controls. All text ≥ 4.5:1 (chart text 5.1–7.2:1). |
| Build | All pass. |

## 2. Issues (ranked)

| # | Sev | Issue | Fix |
|---|---|---|---|
| 1 | P0 | **Imports count as finishing everything on import day.** `importer.ts:100` sets `completed_at` to the import time. An imported watched history adds hundreds of "finished" and "added" on one day. That swamps Finished, Time spent, the heatmap and the pace, and breaks the list-size line. | Treat a finish within ~a minute of the add as "already done when added". Leave it out of finishes, adds and pace. |
| 2 | P1 | **Keyboard focus is invisible on charts.** The new `.recharts-surface:focus { outline: none }` is more specific than the global `:focus-visible` ring. Recharts makes each chart a Tab stop (arrow keys move its tooltip), so keyboard users land on a chart and see nothing. | Use `.recharts-surface:focus:not(:focus-visible)`. |
| 3 | P1 | **The "is my list shrinking" view hides behind the third chart-style icon.** That icon also changes the metric and the description. | Labelled tabs ("Added vs finished" / "List size"), or give list size its own card. |
| 4 | P1 | **Empty cards hide their own controls.** On the area view with "Nothing added or finished", the style switch disappears, even though the list size is known. | Keep the header controls. Judge emptiness per view. |
| 5 | P1 | **Mixed time scopes, mostly unlabelled.** Priority and Hits are all time, Activity is the last year, Waiting longest is now. On "30 days" they don't change, so they look broken. | Add a small scope tag per card, or make Priority follow the range. |
| 6 | P2 | **Confident numbers from thin data.** "~3 yrs" to clear from one finish. A red "↓100%" when 0 against 1. | Show "Not enough finished yet" under 3 finishes. Show the badge only when the earlier period has 3 or more. |
| 7 | P2 | **Chart marks under 3:1 on the card.** Added/Waiting `--s-wait` is 2.82 (dark) and 2.08 (light). Light Games green is 2.66. A 1-finish heatmap cell in light is 1.80. Tables cover most cards, but not the heatmap. | Darken wait and light green to ≥ 3:1, and lift heatmap step 1. |
| 8 | P2 | **Heatmap is mouse-only and noisy.** It has about 371 `role="img"` cells read one by one, can't be reached by keyboard, and has no month labels. | One labelled image plus a table view (or a month summary), and month labels. |
| 9 | P2 | **Time to clear overstates.** In-progress shows count all their episodes, and games their full time to beat. | Subtract watched episodes (`tvProgress`). |
| 10 | P3 | **"Hover" in copy on phones** (Activity, Hits and misses). | "Tap or hover". |
| 11 | P3 | **Range picker:** announced as radios, but each is a Tab stop with no arrow keys. Settings' theme switch already does this properly. | Roving tabindex plus arrow keys. |
| 12 | P3 | **Donut legend rows are buttons that do nothing on click.** | Make them plain list items with hover/focus, or let them toggle. |
| 13 | P3 | **Waiting sparkline draws as a slab** (area from 0, values near 17). | Line only, or a min–max domain. |
| 14 | P3 | **The phone More sheet's Stats link has no `aria-current`.** | Add it. |
| 15 | P3 | **Copy:** "As many added as finished" shows when both are 0; "No dates to go on yet" is vague; disliked bars have no value label. | Small copy fixes. |

## 3. What's good

- **Honest copy in On Deck's voice:** estimates and approximations are stated, and the card titles are real questions.
- **Accessibility basics:**
  - a table view on most cards;
  - reduced motion respected;
  - 44px phone targets;
  - the header readout instead of a floating tooltip on Backlog.
- **Customize:** hide cards, saved per device, a reset, and the last type can't be turned off.

The layout itself is the stock dashboard: 4 tiles, a card grid, a heatmap and a donut. That's fine for an app screen, but most of the personality comes from the copy.

---

## 4. After the fixes (same day)

All 15 issues fixed:
1. **Imports.** Titles finished within 2 minutes of being added, with no earlier finishes, now count as added already finished. They're left out of adds, finishes, pace and the priority card, and a footnote gives the count.
2. **Chart focus ring.** It's back: `.recharts-surface:focus:not(:focus-visible)`.
3. **List size view.** Backlog has labelled "Added vs finished / List size" tabs, so the style switch only changes the style. Saved "area" preferences carry over.
4. **Empty cards.** They keep their controls, and List size is only empty when there's nothing on the list.
5. **Time scope.** Each card shows its scope beside the title (range, "Last 12 months", "All time", "Right now").
6. **Thin data.** Time to clear and the % badge need 3 finishes.
7. **Chart colours.**
   - Added/Waiting are `#857868` (dark) and `#968a79` (light).
   - Light Games is `#14917a`, which passes the palette validator with CVD ΔE 8.7.
   - The heatmap steps are now tokens of at least 3:1.
8. **Heatmap.**
   - It's one labelled image instead of 371.
   - Month labels and a per-month table view were added.
   - Tapping a day works as well as hovering.
9. **Time to clear** counts only unwatched episodes, and time to beat less the Steam hours already played.
10. **Copy** says "Tap or hover".
11. **Range picker and chart-style switches** are one Tab stop, with arrow keys and Home/End.
12. **Donut legend** is a plain list, not dead buttons.
13. **Waiting sparkline** fits to its own range.
14. **The More sheet's Stats link** has `aria-current`.
15. **Copy fixes:** a no-activity note, "These titles have no added date yet.", value labels on disliked bars, and a Settings link when no source is connected.

Also fixed along the way:
- the tile sparklines were Tab stops inside an `aria-hidden` wrapper;
- the "Not available" label wrapped.

### Re-review

| Lens | Before | Now |
|---|---|---|
| Nielsen | 27 / 40 | **29 / 40** |
| Detector | 0 / 0 | **0** in source, **0** live at both widths |
| Probe | 1 contrast issue, 3 mark colours under 3:1 | No overflow. No unnamed controls. No low-contrast text in either theme. The only small target is an inline "Settings" link in a sentence, which WCAG exempts. |
| Keyboard | Chart focus invisible | Rings on all controls and charts. The range picker moves with arrows. |
| Build | Pass | Pass (Stats chunk 519 KB, 145 KB gzipped) |

### New findings (round 2, not yet fixed)

| # | Sev | Issue | Fix |
|---|---|---|---|
| 16 | P1 | Charts are unnamed `role="application"` Tab stops. Arrow keys move the Backlog cursor, but the header readout only follows the mouse. | Give each chart an `aria-label` that points to its table. Drive the readout from the active index, or drop the chart's keyboard layer where the table covers it. |
| 17 | P2 | Hits and misses reuses type colours: liked is the Movies blue, and didn't-like sits near the TV orange. | Use a liked/disliked pair outside the type palette. |
| 18 | P2 | The range picker's scroll box clips its focus ring, and at 390px "All time" is cut off. | Inset the ring. Use short labels on phones or let the picker wrap. |
| 19 | P2 | Sparse data shows a wall of "Nothing…" boxes and an empty year grid. | One page-level message with "See all time". Collapse empty cards. Hide Where you watch when no screen types are on. |
| 20 | P3 | Copy says "Plex, Jellyfin" but not Emby. | Name the linked server. |
| 21 | P3 | Customize has no Escape or close button, and opens away from its button. | Add Escape and a close button. |
| 22 | P3 | The y-axis reads 0–4 when the maximum is 1. Some month bars have no label. The chart-style switch stays active while the table shows. The "Show" group label is vague. | Small fixes. |

The priority card's import gap the round-2 reviewer found (#5 in its list) was fixed before this write-up.

## 5. Round-two findings #16–#22 fixed (same day)

- **16 Charts.**
  - Recharts' keyboard layer is off on every chart. It made each chart an unnamed `role="application"` Tab stop whose cursor the header readout couldn't follow.
  - Each chart is now one `role="img"` with a name that points to its table view. Hits and misses reads out its numbers in full.
  - The Pie's inner Tab stop is removed.
- **17 Hits and misses** uses `--color-good` / `--color-bad`, so it no longer shares colours with Movies and TV. Bars on either side of zero plus value labels mean colour isn't the only cue.
- **18 Range picker.**
  - Options in segmented pickers draw their focus ring inside (`.ring-inset`), so the scroll box can't clip it.
  - Phones show short labels (30d, 90d, 12m, 2026, All), and the full names stay as accessible names. At 390px the group is 232px wide with no scrolling and 44px targets.
- **19 Sparse data.**
  - With no finishes in the range, one message at the top says so and offers "See all time".
  - Finished by type and Time spent collapse.
  - Activity says "Nothing finished in the last year yet" instead of an empty grid.
  - Where you watch hides when Movies and TV are both off.
- **20 Server wording:** "Connect your media server or streaming services", which covers Plex, Jellyfin and Emby.
- **21 Customize.** It sits under its button, has a × close button, closes with Escape (from inside the panel or on the button), and puts focus back on Customize.
- **22 Small fixes.**
  - Small counts get whole-number ticks that stop at the data (a top of 1 reads 0–1).
  - Month labels are "Nov 25, Dec, Jan 26, Feb…", and up to 13 periods all get a label.
  - The chart-style switch hides while the table shows.
  - The Backlog tabs are labelled "Backlog view".

**Checks after:**
- typecheck: pass;
- build: pass (Stats 522 KB, 146 KB gzipped);
- detector: 0 in source, 0 live at desktop and 390×844;
- the DOM shows no `role="application"` stops and 6 named chart images;
- Escape and focus return were checked;
- the phone range picker was checked.

**Limits:**
- The browser pane was hidden, so charts couldn't draw for a final visual look.
- No third Nielsen pass was run.
