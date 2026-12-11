# UX review: Settings → Connections mockup (version E): 2026-11-30

> **Status (Dec 8, 2026):** Built. Settings → Connections uses this layout (`src/pages/connectionShell.tsx`); the mockup is gone.

A review of the proposed Connections layout before it's built. The mockup is in `src/pages/ConnectionsMock.tsx` and is shown in dev only at `/mock-connections?v=E`. It uses sample data and isn't wired to anything.

The layout:
- **Below 1024px:** rows that unfold.
- **From 1024px:** cards that grow in place.
- **Logos:** one colour, with a faint lemon tint.

**How it was done**
- **Screen-size sweep:** 15 widths from 320 to 2000px, with an item closed and open each time. It checked:
  - horizontal overflow;
  - clipped text;
  - small tap targets;
  - card widths.
- **Impeccable critique, two independent reviewers:**
  - A: a design review with Nielsen scores. It checked 390, 900 and 1280px, in dark and light, using mouse and keyboard.
  - B: the detector on the source, and on the live page at 390×844 and 1280×900. It also took measurements in a real browser: contrast, targets, focus rings and `aria-expanded`. The overlay was skipped because the browser pane was hidden.
- **Web Interface Guidelines pass** on version E's code.
- **Limits:**
  - Sample data only.
  - There was no screen-reader pass.
  - The real Settings column is 672px wide, so the mockup was narrowed to match after the sweep.

## 1. Screen sizes

| Width | Layout | Result |
|---|---|---|
| 320–767 | Rows (phone, no sidebar) | No overflow. 44px targets. |
| 768–1023 | Rows (sidebar showing) | Cards were 147–191px wide here and clipped the server name and sync time. **Fixed:** cards now start at 1024px. |
| 1024–2000 | Cards (3 across, 216px each in the 672px Settings column) | No clipped text after the fixes. |

## 2. Scores (before the fixes)

| Lens | Result |
|---|---|
| Nielsen | **23 / 40**. Lowest: control & freedom 2, consistency 2, error prevention 2, recognition 2, flexibility 2, error recovery 1. |
| Detector | 0 in source. 1 live: the Emby "Jellyfin is connected" line was 3.3:1 in dark and 2.8:1 in light, because `opacity-60` was stacked on muted text. Also 1 advisory about the flat type scale. |
| Probe | No overflow. No unnamed controls. Focus rings on everything. Desktop "Set up GOG" dropped focus to the page. |

## 3. Issues found, and what was done

| # | Sev | Issue | Fix (done in the mockup) |
|---|---|---|---|
| 1 | P0 | **Switching from one open item to another closed both.** The click-away handler and the button's toggle raced, so a second click was needed. | The click-away ignores the item buttons, so a click on another item swaps straight to it. Checked on phone and desktop. |
| 2 | P1 | **Focus was lost.** Desktop "Set up GOG" removed itself on open, and Escape or Cancel left focus on the page. | Opening a setup form focuses its first field. Closing returns focus to the item's button. The setup button stays in place and becomes "Close". |
| 3 | P1 | **Escape threw away typed text**, though click-away protected it. | With typing in progress, the first Escape only leaves the field and the second closes. Escape no longer closes items when pressed elsewhere, such as in search. |
| 4 | P1 | **Emby was a dead end.** It had a disabled button on desktop with no announced reason, an enabled "Add" on phones, and low-contrast text. | No button on either layout. It says "Disconnect Jellyfin to use Emby" in full-contrast text; only the logo is dimmed. |
| 5 | P2 | **Three lemon "Import…" buttons competed**, and settings and Disconnect hid behind an unlabelled chevron on desktop. | Import is now a plain button, next to a labelled "Manage ⌄" button. Lemon is left for real primary actions. |
| 6 | P2 | **Things production has that the mockup lacked.** | Added Change for Seerr. Disconnect lines up with the panel edge. The real build reuses production's undo toast, result lines and loading rows. |
| 7 | P3 | **In light theme, the open card and logo tint were too faint.** | The open card uses the darker accent ink for its border. The logo tile tint was raised slightly. |
| 8 | P3 | Inconsistent wording: "Add" vs "Set up", and "details" vs "settings". | "Set up" everywhere. The chevron is named "<Service> settings". |

## 4. After the fixes

- **Detector:**
  - 0 findings at 1280×900.
  - At 390×844, only the flat-type advisory remains. It's the same as the current Settings page: group labels are 14px semibold.
- **Behaviour, scripted on phone and desktop:**
  - switching items works in one click;
  - the GOG form gets focus;
  - the first Escape keeps the typed text, and the second closes;
  - focus returns to the item's button;
  - Emby has no buttons.
- **No overflow** at any width.

## 5. Status of the open items (checked against the code, 2026-12-11)

This section used to list what was open for the real build. Checked against the code on Dec 11, 2026:

- **Last-sync times: built.** Commit `759b22e` rebuilt Settings → Connections "with real sync times". Plex, Jellyfin (which also covers Emby), Steam and GOG each stamp `profiles.<service>_synced_at` when a sync reaches the service (`stampSynced` in `supabase/functions/_shared/activity.ts`). The page shows "Synced 5 min ago", or "Not synced yet" with no stamp. Seerr isn't a stamped service.
- **Error states:** the real forms have result lines under them (`role="status"`). Each error case (bad address, private Steam or GOG profile, unreachable server) has not been re-tested since the rebuild.
- **Plex server choice:** partly done. Commit `29e2452` lets you pick which of your Plex servers to track a title from, saved per title. The connection card itself only lists the server names (up to two, then "and N more"); I found no switcher there.
- **Card width: done.** Connections widens from 1024px (up to 64rem) in `29e2452`.
- **Emby and Jellyfin:** settled as separate items again (`5f6357f`): while one is linked, the other has no buttons and says "Disconnect X to set up Y".
- **Where Import lives:** open. Each connected item has its own import link; there's no separate decision recorded.
