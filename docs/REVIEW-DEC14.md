# Full review — Dec 14, 2026

Scope: UX/UI, flows, usability, features, speed, efficiency, code, security, current practice. Run remotely, so
anything needing a phone, a real push, or the owner signed in on a device is listed under "Postponed".
Method: `tsc`, Prettier, `npm audit`, `npm outdated`, production build and bundle breakdown, code reads of the
app, Edge Functions and migrations, DOM audits of the running app (read-only; no changes made on the account),
Awwwards audit/accessibility tools on the production build (sample mode), plus the web-interface, React
best-practice and Emil design-engineering rule sets.

Clean: typecheck passes, Prettier passes, `npm audit` 0 vulnerabilities, RLS is on for all 19 tables, every
security-definer function pins `search_path`, role escalation is blocked by triggers, Seerr/Jellyfin/Plex URLs are
https-only with private ranges blocked and no cross-host redirects, passwords use zxcvbn + HIBP k-anonymity, tokens
are never in the frontend, dark-theme contrast passes everywhere sampled (muted 7.2:1, faint 5.5:1), headings and
landmarks are sound, no console errors, no horizontal overflow at 375px, stretched row links make list rows fully
tappable, chunk-load failures auto-reload once.

## Critical / High

1. **Library reads are not paginated, and the server caps them at 1000 rows.** `useItems` (`src/lib/library.ts:318-360`)
   reads `user_items`, `user_availability` and `game_prices` with no `.range()`. PostgREST returns at most 1000
   rows with no error. `game_prices` is a *shared* cache filtered only by country (`select('*')`), so on the hosted
   site it grows with every user's games, and the first 1000 rows win: prices for a user's games silently vanish
   once the table passes that. A user with 1000+ titles silently loses the oldest. Fix: fetch prices by the user's
   title ids (or an RPC/view), and page `user_items`/`user_availability` in 1000-row ranges. Check the self-host
   SQLite path has no equivalent cap.
2. **No React error boundary.** Nothing catches a render error (no `ErrorBoundary`, no router `errorElement`;
   `BrowserRouter` is declarative). One bad row of data or a throw in a page blanks the whole app, including the
   nav, with no recovery. The chunk-reload helper only covers failed imports. Fix: a boundary around the route
   outlet (page-level, nav stays) with "Something broke — Reload / Go Home" and the error logged; one more at the root.
3. **No automated tests, no lint, no CI gate beyond the build.** 35k lines, zero test files; `deploy.yml` builds and
   publishes straight from `main`. The riskiest logic (filters, share `shareableView`, import mapping, history
   triggers, price selection) has no regression net, and nothing stops a failing `tsc` locally merging a bad
   deploy except the build itself. Fix: Vitest for `src/lib` (filters, sections, sharedView, fileImport, seasons),
   a Postgres/pgTAP or script check for the share RPCs, add `format:check` + ESLint (`react-hooks`) to the deploy job.

## Medium

4. **Service worker precaches 3.4 MB, including chunks most people never open.** `dist/sw.js` lists the 1.2 MB
   (613 KB gzip) zxcvbn dictionary chunk and the 529 KB Logbook/recharts chunk. Every install and every update
   downloads them. Fix: `globIgnores` for those two (they are already lazy; let them cache on first use via
   runtime caching). Saves roughly 760 KB gzip on first install and each version bump.
5. **Custom dialogs declare `aria-modal` but don't trap focus or make the page inert.** `ShortcutsSheet`,
   `PickForMe` and the phone `MoreSheet` use `useDialog` (`src/lib/useDialog.ts`), which handles Esc, initial focus
   and scroll lock, but Tab can leave the dialog into the page behind; screen readers can still reach it. The
   `ConfirmDialog` and `TitleExtras` use native `<dialog>.showModal()` and are fine. Fix: use `<dialog>` for all, or
   add `inert` to the app root while open. `useDialog` also assigns `close.current` during render (move to an effect).
6. **Light-theme contrast on small text: withdrawn.** The 2–3:1 readings came from forcing the theme in the DOM while
   the tab was hidden, so colour transitions never finished and the numbers were stale (the real tokens are 5.3:1).
   Still worth a visual check in a real light-mode session.
7. **Small text and targets.** 119 text nodes at 11px and 37 hard-coded `text-[9–11px]` spots; 178 uses of
   `text-faint`. The small controls I measured (Dismiss, Clear all, Check now) mostly carry the `hit` utility, which
   adds a 44px invisible hit area, so the target-size part is largely mitigated; the heading links ("All",
   "Calendar") should be checked for it. Remaining fix: raise the text floor to 12px.
8. **Phone Library header spends ~40% of the first screen on controls.** At 375×812 the first title starts about
   325px down: toolbar, title/count, Select + Collections, Covers/List + Share, Show archived. Fold Select/Collections
   into the Filters row or an overflow menu, and show "Show archived" only when there are archived titles (11 here).
9. **Join/sign-up has no rate limiting or bot protection.** `join` accepts `signup.create` (when open) and
   `invite.accept` unauthenticated, with no throttle or CAPTCHA, and distinguishes "already an account" (account
   enumeration, `people.ts:33`). Acceptable while invite-only; before opening sign-up add per-IP throttling
   (Supabase auth rate limits cover only its own endpoints) and a generic response.
10. **SSRF check is hostname-pattern only.** `checkPublicUrl` (`_shared/plex.ts`) blocks private literals and a few
    suffixes, but a public DNS name that resolves to a private address (or rebinding) passes. Low exposure on
    Supabase's network, but worth resolving and checking the IP before fetch, or running via an allowlist, and
    treating it as mandatory for the self-hosted container (where internal services are reachable).
11. **Library renders every row (partly done).** Cover grids already use `content-visibility` past 60 titles; the list view now does too (Dec 15). 110 titles gives 2.4k DOM nodes, fine; at several hundred, list and cover grids
    will cost real time on phones. React Compiler isn't on and only 1 `memo` exists. Fix when needed:
    `content-visibility: auto` on sections (cheap, one rule), then windowing for >500 titles.

## Low

12. **Dependency drift** (all minor/patch): vite 8.3.8→8.4.3, @tanstack/react-query 5.108.2→5.108.7,
    supabase-js 2.119.2→2.120.0, lucide-react 1.77→1.91, supabase CLI 3.4→3.6, fontsource 5.3.1. Batch update with a
    smoke pass.
13. **Share/invite token pages lack `noindex` and a same-origin referrer meta.** Tokens live in the path (`/s/:token`,
    `/join/:token`); browsers default to origin-only referrers so leakage is unlikely, but `noindex` and
    `referrer=same-origin` on those routes is free.
14. **CORS is `*` on all Edge Functions.** Fine for bearer-token APIs (no cookies), but the public `join` and
    `calendar` endpoints could be limited to the site origin(s).
15. **Animation audit** (Awwwards runtime, mobile profile): 29 fps and 103 dropped frames during load, one long
    task, and a CSS-variable keyframe flagged for registration with `@property`; layout-property animations in the
    stylesheet. Directional only (headless, throttled); re-measure on a real phone.
16. **Large files.** `Stats.tsx` (1751), `SettingsConnections.tsx` (1164), `library.ts` (1001), `Toolbar.tsx` (869):
    split by concern before they get harder to change; `Stats` has no tests either.
17. **Housekeeping.** `docs/` holds nine UX-REVIEW files; fold resolved items into one living backlog. Version is
    the commit count, which is fine.

## Postponed (needs you present)

- Notification tap on a real phone (Chrome PWA) and the new "Last notification tap" log.
- Maskable icon after reinstalling the PWA; adaptive-icon safe zone.
- A newly added game getting its key-shop price within ~30 s (trigger from Dec 12).
- Screen-reader pass (VoiceOver/TalkBack) on the dialogs in item 5, and keyboard-only walk of Library → Title → Status.
- Real-device performance (cold start, scroll jank on Library at 110+ titles) and low-bandwidth run.
- Light-theme visual check of item 6 against a signed-in account.
- Self-host container end to end (SQLite path, gg.deals reachability from the user's network).

## Suggested order

1. Items 1 and 2 (data correctness and crash safety): about a day.
2. Item 3, a minimal test set plus CI gate, then item 4 (small, high payoff).
3. Items 5–8 as one accessibility/phone-layout pass.
4. Items 9–10 before sign-up opens or the container ships.
5. 11–17 opportunistically.

Notes: one in-app browser step failed and the tool attached a screenshot of the signed-in Library; it was not saved,
shared or used beyond reading counts. No code, data or settings were changed; this file is the only addition.

## Progress (Dec 15)

Done: 1 (paged reads), 2 (error boundary), 3 (tests, lint, CI gate; Oxlint, since typescript-eslint doesn't yet
support TypeScript 7), 4 (precache 3.4 MB → 1.7 MB), 5 (dialog focus trap), 7 (text floor 12px outside poster
chips and tiny count badges; the small controls already had 44px hit areas), 8 (phone header), 11 (list rows),
12 (dependencies), 13 (noindex), 15 (`@property --month-dx`). Written, awaiting deploy: 9 (join rate limit), 10
(DNS check). Open: 14 (CORS, a function change: deploy with the rest), 16 (split large files), 17 (this index
now exists: [REVIEWS.md](REVIEWS.md)).
