# UX review: the TV Tracking panel, with episode synopses: 2026-12-01

A review of the Tracking panel on a TV show's title page, including the new episode synopses (click an episode's name to unfold it; one open at a time; Next up's open by default). Reviewed on the real account, on Foundation (`/title/69b42282-…`). Files: `SeasonList.tsx`, `TvProgress.tsx`, `StatusControls.tsx`, `ConfirmDialog.tsx`.

Method: dual-agent (A: Impeccable critique, Nielsen rubric, live at 1280px dark · B: Impeccable detector, CLI plus in-page overlay at 1024px and 375px), plus a browser probe, a keyboard pass and scripted flows.

**How it was done**
- **Build checks:** typecheck, production build, `deno check` of the tmdb function and `prettier --check` all pass.
- **Detector** (B): 0 findings in the 4 source files; 0 on the live page at desktop and phone width.
- **Critique** (A): Nielsen scores, personas, cognitive load. A's tab closed partway (the browser pane restarted), so A saw phone, light theme and the Caught up dialog from code only. I covered those live.
- **Browser probe:** 1024px and 390px; dark, and light (the theme attribute flipped in the page only, nothing saved). Checked overflow, target sizes, unnamed controls, contrast and focus rings.
- **Keyboard:** Tab through ticks and names, Enter on a name, Esc on both dialogs.
- **Scripted flows, all put back afterwards:**
  - Tick then untick E06.
  - Mark all 10 watched, then Undo.
  - Mark unwatched dialog, cancelled.
  - Caught up dialog, cancelled.
  - The account ended exactly as it started: Season 2 at 5/10, In progress, Next up S02E06.
- **Limits:** no screen-reader pass; a failed save was not simulated.

## 1. Scores

| Lens | Result |
|---|---|
| Nielsen (A) | **27 / 40.** Lowest: error prevention 2, error recovery 2, help 2. |
| Detector (B) | 0 findings, in code and live. |
| Probe | No overflow at 390px or 1024px. No unnamed controls. Contrast passes AA in both themes (light: synopsis 7.2:1; numbers, dates, year and note 6.0:1). On phone, tick and name rows are **40px tall**, under 44. |
| Flows | All worked: tick moves Next up, untick restores it, Mark all gets an Undo that restores exactly, both dialogs cancel cleanly. |

**Design specificity:** specific, not template work. It has its own voice ("Dropped it", "Ticks you change here stay as you set them"), a warm palette, and careful sync edge cases. The generic leftovers are the "Confirm" button text and the stack of small faint captions.

**What works:** Next up answers "what's next" with no clicks, and its synopsis is already open in the list. One synopsis at a time keeps the list a list. The sync wording is honest and plain.

## 2. Priority issues

| # | Sev | Issue | Seen | Suggested fix |
|---|---|---|---|---|
| 1 | P1 | **Mark unwatched? pre-focuses a button that only says "Confirm".** Enter on a tick, then Enter again, unwatches an episode Plex says you saw. | Live | Name the action ("Mark unwatched"). Keep the dialog, but say what the button does. |
| 2 | P1 | **Focus drops to the page body when either dialog closes.** A keyboard user loses their place in a 30-row list. | Live, both dialogs | Remember the focused element when the dialog opens; focus it again on close. |
| 3 | P2 | **The tick's focus ring is cut off on the left.** The tick sits flush against the season list's clipping edge, so only part of the ring shows. | Live | A little left padding inside the list, or an inset ring on the ticks. |
| 4 | P2 | **A row has two targets that look the same.** The tick and number mark it watched; the name opens the synopsis. Both are plain text, and a single tick has no Undo, so a mis-aimed click (easy on a phone, 10px apart) changes data silently. | Live and code | Give single ticks the same Undo toast as Mark all. Optionally a hover underline on names that have a synopsis. |
| 5 | P2 | **Phone rows are 40px tall**, under the 44px target. | Live, 390px | `min-h-11` on phone for the tick and name (the `sm:` heights stay). |
| 6 | P2 | **When synced, Next up has no "Mark watched" button and W does nothing.** The quickest path disappears for Plex users who sometimes tick by hand. | Code (A) | Show a quieter Mark watched under Next up when synced, through the held-tick path the list already uses. |
| 7 | P3 | **The Progress row shows a second episode code** ("S02E05 BANANA") right under Next up's S02E06, without a label. | Live | Label it ("Last watched on Plex: S02E05") or fold it into the Synced pill. |
| 8 | P3 | **"Mark all 10 watched" reads as a footnote** (xs, faint, under the sync note). | Live | text-sm muted, lined up with the tick column. |
| 9 | P3 | **Each episode is two Tab stops** (tick, then name): 20 stops in one open season. | Live | Acceptable as is. Arrow keys within a season would fix it, at real cost. |

## 3. Minor observations

- After you tick Next up, its synopsis stays open while Next up moves on to the next episode. That's fine (you may still be reading it), but one could argue it should follow Next up.
- Why a tick disagrees with Plex ("Set by hand…") is a hover title only, so touch users never see it.
- Lemon means next up, hover and focus all at once. Workable, but a lot for one colour.
- A noticed the sidebar saying "Partly on your Plex" while Season 2's rows show no Missing tags. Not checked; may simply be Season 1 or 3.

## 4. Persona red flags (A)

- **Power user:** W silently does nothing when synced. Mark all is at the bottom of a list you have to unfold first.
- **Keyboard / screen reader:** issues 1–3 above. Otherwise good: ticks are labelled checkboxes ("S02E06 … (next up)"), and seasons and names carry aria-expanded.
- **Phone:** issues 4 and 5. The hover-only hints vanish.

## 5. Fixed the same day (issues 1–6)

1. The unwatch dialog's button says what it does: "Mark S02E01 unwatched".
2. Both dialogs hand focus back to whatever opened them (the tick, the status button). The dialog closes first, since a modal dialog makes the rest of the page inert.
3. The ticks draw their focus ring inside (`.ring-inset`), so the list's clipping edge no longer cuts it.
4. A single tick or untick says what it did, with Undo, like Mark all.
5. Phone rows (seasons, ticks, names) are 44px tall; desktop sizes are unchanged.
6. When synced, Next up offers a quieter outlined "Mark S02E06 watched", and W works again. It's a tick held by hand, as in the list ("Set by hand (Plex has it as not watched)"), with Undo.

Checked live on the account, every change put back: dialog label and focus return (both dialogs), ring, 44px rows at 390px, single tick plus Undo, synced Mark watched plus Undo.

## 6. Issues 7 and 8 fixed (2026-12-08)

7. The synced box reads "Last watched S02E05", so it no longer looks like a second next episode under Next up.
8. "Mark all N watched" is regular-size muted text, lined up with the ticks, instead of a faint footnote.

Issue 9 stays as it is (accepted in the review).
