# UX review: episode breakdown mockup: 2026-12-01

> **Status (Dec 8, 2026):** Built. The episode list is in the Tracking card (`src/components/SeasonList.tsx`); the mockup is gone.

A review of the proposed episode list in the title page's Tracking card, before it's built. The mockup is in `src/pages/EpisodesMock.tsx`, shown in dev only at `/mock-episodes`. It uses a made-up show and isn't wired to anything.

The design:
- Click a season's name to unfold its episodes.
- Click an episode to mark just that one watched or not (gaps allowed; Next up is the first unticked aired episode).
- Each episode shows its availability on the media server.

**How it was done**
- **Screen-size sweep:** 11 widths from 320 to 2000px, both seasons open. It checked horizontal overflow, cut-off names and small targets.
- **Impeccable critique** (reviewer A): Nielsen scores at 390×844 and 1280×900, dark and light, mouse and keyboard.
- **Impeccable detector** on the source, and on the live page at 1280×900 and 390×844.
- **Web Interface Guidelines pass** on the code.
- **Behaviour, scripted:** single-episode ticks, Next up, request, season-wide mark with undo, keyboard.
- **Limits:** made-up data; no screen-reader pass; light theme looked at by reviewer A only.

## 1. Scores (before the cleanup)

| Lens | Result |
|---|---|
| Nielsen | **26 / 40**. Lowest: consistency 2, error prevention 2, flexibility 2, aesthetic & minimalist 2. |
| Detector | 0 in source. Live: only the flat type-scale advisory, the same as the rest of the app. |
| Sweep | No overflow. Ticks were 16×16px on desktop (under the 24px minimum). At 320px, 10 of 14 names were cut off, and the "Next up" tag was cut off with them. |

## 2. Issues found, and what was done

| # | Sev | Issue | Fix (done in the mockup) |
|---|---|---|---|
| 1 | P1 | **"On Plex" on 8 of 10 rows** made a column of green dots that hid the one row that mattered. | Rows show a status only when something needs doing: **Missing · Request** (orange, and it's the request button) or **Requested**. Everything else just shows its air date. |
| 2 | P1 | **Status and date each had a column**, with ~300px of empty space between the name and them. The date was hidden on phones. | One right-hand slot: the status if there is one, otherwise the short date ("Sep 18"; "Out Dec 8" for upcoming). Dates now show on phones too. |
| 3 | P1 | **"Missing" said up to four times** (season header, row, footer link, Next up). | Season header says "N missing" only while folded. The row's label is the request. The footer link is gone. Next up shows a status only when it isn't simply available ("Not on Plex" / "Requested"). |
| 4 | P1 | **Small targets, and a dead zone**: only the 16px tick toggled the episode. | The tick, number and name are one button (`role="checkbox"`), full row height (40px on phones, 32px on desktop). |
| 5 | P2 | **Loud ticks**: nine green rings with checks. | Watched: just a small green check, no ring. Unwatched: a faint ring. Next up: the ring in accent ink (this replaces the "Next up" tag). |
| 6 | P2 | **Upcoming episodes padded the list** ("Episode 3", "Episode 4", "Not out yet" ×3, "TBA"). | Only the next upcoming episode gets a row; the rest are one line: "2 more coming, next Dec 15". |
| 7 | P2 | **"Mark season unwatched" cleared a season in one click, with no undo.** Its footer wrapped to two lines on phones. | "Mark all 10 watched" / "Mark all unwatched" uses the app's undo toast. One line, aligned with the episode names, and hidden when a season has only one episode out. |
| 8 | P3 | **Three left edges** (rail, chevron, ticks) and an "E" on every number. | Rail removed; ticks sit under the season chevron. Numbers are "01", in tabular figures. |
| 9 | P3 | **Focus ring flashed green** (the tick's colour transition also animated the outline). | The transition is limited to border and text colour. |
| 10 | P3 | **The unfold ignored reduced motion.** | `motion-reduce:transition-none` on the unfold and the chevron. |
| 11 | P3 | **Cut-off names had no way to read them.** | Full name in a `title` tooltip. |

**Not done (for the real build):**
- Light theme: season bars use the darker accent ink while the overall Progress bar is bright yellow. The same is true of the current production card, so it's a separate change.
- Shift-click to mark a range of episodes (suggested by reviewer A).
- The mockup's media-server switch has no arrow-key support; it's a mockup-only control.

## 3. After the cleanup

- **Per row:** six elements (tick, E-number, name, dot, status, date) down to four (tick, number, name, one slot), with colour only where something needs doing.
- **Sweep:** still no overflow at any width. Episode rows are full-width targets. At 320px, 4 names are cut off instead of 10 (they now get the width the status column took). The small targets left are text buttons (season name, Request, Mark all), which get the app's 44px tap area on phones, as elsewhere.
- **Detector:** only the flat type-scale advisory remains, as across the app.
- **Behaviour, scripted at 1280px:**
  - ticking E07 moves Next up to S02E01; unticking E03 brings it back to S01E03 and leaves E04 ticked;
  - Request turns "Missing · Request" into "Requested";
  - "Mark all 10 watched" shows "Season 1 marked watched · Undo", and Undo puts every tick back;
  - Space toggles a focused episode; an upcoming episode has no checkbox.

## 4. For the real build

- A per-episode watched record (database migration), and a rule for how it works with Plex/Jellyfin sync.
- Episode names and air dates per season from TMDB.
- Per-episode availability from Plex/Jellyfin; Request goes through Seerr, as titles do now.
