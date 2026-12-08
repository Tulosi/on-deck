# Performance plan (draft for review)

> **Status (Dec 8, 2026):** Done. Steps 1–6 are built (see each step’s **Done** note); step 7 was decided against. The "Nothing here is built yet" below is from when it was written.

Measured on 2026-12-03 on the owner's real account (95 titles), reloading Home on the dev server. Edge function
and database times are real network times; bundle sizes are from a production build. Nothing here is built yet.

## What a Home reload does today
- **About 66 network calls** in the first 10 seconds.
- **Sign-in refresh first (1.2 s).** When the saved sign-in has expired, every other call waits for it.
- **Home shows a skeleton until three small reads come back**, even though the library itself is saved on the
  device. Those reads are your dismissed titles, New for you and your profile. Only the library is kept on the
  device today, so Home waits on the network (0.6 s, or about 1.8 s with the sign-in refresh).
- **Up next cards wait 3–3.8 s** for Plex (`plex-watch`, five at once) before the skeleton turns into the final card.
- **The whole library is downloaded 4 times** (about 370 KB each, 0.4–1 s each). Every background check that
  finishes (prices, availability, Steam, GOG, Plex sync) reloads it.
- **10 background functions** run on every visit: availability, prices, Steam, GOG, importer ×3, Jellyfin,
  plex-link, tmdb. Most find nothing to do.
- **Duplicate reads:** the profile is read 6 times with different columns, notifications twice, collections and
  collection items 3 times. Some of this may only happen on the dev server (React runs effects twice there), so
  each one gets checked on a production build first.
- **The bundle is fine.** First load is about 190 KB gzipped (React, Supabase, router, app). The service worker
  keeps it after that. The only heavy page is Stats: its chart library is 146 KB gzipped, loaded on first visit
  to Stats.

## Plan, biggest payoff first

### 1. Home opens straight onto its final state (biggest win)
Keep the small Home reads on the device alongside the library: dismissed titles, New for you, the profile,
import skips, and the last Plex / Jellyfin answer for each Up next card. A returning visit then draws Home
complete from the saved copy at once, with no skeleton, and refreshes in the background. The sign-in refresh no
longer holds up the first screen.
- Where: `src/lib/offlineCache.ts` (`shouldKeep`), `CACHE_BUSTER` bump.
- Watch for: a dismissed title must stay dismissed. The saved copy is always newer than or equal to what's shown.
- Check: reload Home with the network slowed. It should show the final page at once, with no flash and no slide.

### 2. Faster Plex answers for Up next (3–3.8 s → aim for under 1 s)
`plex-watch` does everything in order, on every call:
1. reads the token from Vault;
2. asks plex.tv for your server list;
3. tries each of a server's addresses one at a time (an unreachable local address waits for its timeout);
4. searches, then fetches the show, then all its episodes.

Changes:
- Remember the address that worked last time for each server, and try it first. Otherwise try the addresses
  at the same time and use the first to answer.
- Keep the plex.tv server list for a few minutes instead of asking every time.
- Where: `supabase/functions/plex-watch/index.ts`, `_shared/plexServers.ts`. Needs a function deploy (your OK).
- Together with item 1, the card shows its last known state at once and updates only if something changed.
- **Done (2026-12-03):** the server list and the address that answered are remembered by a warm function for
  10 minutes, servers are searched at the same time, search matches are checked at the same time, and the
  activity / last-synced writes finish after the reply. Five lookups at once (as on Up next): warm 0.9–1.2 s,
  was 1.0–1.7 s; a cold function is unchanged at about 2 s. Of a warm lookup, about 0.1 s is checking your
  sign-in, about 0.3 s reading the Plex token, and 0.3–0.6 s Plex itself answering the search. Pass
  `timing: true` to plex-watch to see the split. Caching the token in the function was left out: unlinking Plex
  must stop lookups at once.

### 3. Download the library once per visit, not four times
Collect the background checks' "something changed" signals and reload the library once after they finish,
instead of once per check. Steam and GOG should only trigger a reload when they actually changed something.
- Where: `usePriceRefresh` / `useAvailabilityRefresh` in `src/lib/library.ts`, the Steam / GOG sync hooks, and
  `plexSync.ts`.

### 4. Make the library download about 60% smaller
Of the 373 KB, 173 KB is `release_dates`: TMDB's release dates for every country, kept on each movie. Only your
country's dates are used. Overview (28 KB) and cast (25 KB) are only needed on the title page.
- Keep only the needed countries when a title is saved (tmdb function), and tidy the stored copies once. Or leave
  storage alone and select fewer fields in the library read.
- Where: `supabase/functions/tmdb`, `src/lib/library.ts` (the `user_items` select). Needs a deploy, and possibly
  a one-off migration (your OK).
- Also makes the copy kept on the device smaller and quicker to restore.
- **Done (2026-12-03):** movie release dates moved to their own column, `titles.release_dates` (migration
  20270109000000; the tmdb function writes there), and the library read lists the title columns it uses instead
  of `titles(*)`. The full library read went from 440 KB to 262 KB (−40%). Overview and cast were kept: about
  50 KB together, not worth a second read on the title page.

### 5. Fewer background calls on each visit
Remember on the device when each background check last ran. Skip it if it ran in the last hour: the daily server
job already keeps availability and prices fresh. That cuts about 10 function calls per visit to the few that are
due, and with them the reloads in item 3.
- Where: the `use*Refresh` / sync hooks mounted in `AppShell`.
- **Done (2026-12-03):** `src/lib/backgroundChecks.ts` runs availability, prices, Steam and GOG at most once an
  hour per device (times in `src/lib/checkTimes.ts`), and the Plex / Jellyfin watch sync follows the same rule
  (just-added titles always). A reload within the hour: no background function calls, one library download,
  12 requests in all (66 before step 1). **Check now** on Home's sync line runs everything again for every title
  (about 40 s on the owner's account; the line reads "Checking…" meanwhile, then "Updated just now"), and the
  watch sync carries on through every title in the background.

### 6. Remove duplicate reads
One profile read with all the columns Home needs instead of six. Then de-duplicate the notifications and
collections reads, and check the timezone update isn't sent twice. Confirm each duplicate on a production build
first.

- **Done (2026-12-03), checked on a production build:** most of the repeats were the dev server running effects
  twice. The real ones: the timezone was written twice on every load (now one write, and none when the saved
  profile already has it), and the library read your region separately before reading prices (now taken from the
  saved profile, so the prices read starts at once). Notifications are still read twice on purpose: once for
  New for you (all of them) and once for the bell (only uncleared ones). A Home reload on a production build:
  15 requests before this step, 9 after.

### 7. Optional: a lighter Stats page
Its chart library (recharts) is 146 KB gzipped. The charts there are simple bars and lines, so they could be
drawn directly as SVG. This only helps the first visit to Stats, so it comes last.
- **Decided (2026-12-03): keep recharts.** A hand-drawn SVG mockup of every Stats chart looked almost the same
  and was about 4 KB instead of 146 KB, but it only speeds up the first visit to Stats, and recharts keeps the
  grow-in animation and tooltips without extra code to maintain.

## Not worth changing
The main bundle size, fonts, code splitting (pages already load on demand) and images (already cached by the
service worker).

## Suggested order
Items 1 and 3 together (client-side only, no deploys), then 2 (function deploy), then 4 and 5, then 6. Measure
again after each step with the same reload test.
