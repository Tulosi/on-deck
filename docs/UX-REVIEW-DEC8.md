# UX review: everything built on Dec 8, 2026

> **Status (Dec 8, 2026):** all findings fixed and shipped in 2789be6. Migration
> `20270117000000_password_flag.sql` (the guard on `must_change_password`) is applied, and the importer is redeployed
> (Jellyfin's wider episode window, finding 26; not yet confirmed that Tires now shows up). Checked with tsc, Prettier, the build, `deno check`/`deno lint`, and a signed-in
> look at Home, a title page, the account menu and Settings. Not walked end to end yet: Join, Add account, the weak
> password gate and the user guide from the start; those need a throwaway account. Left for later on purpose: merging
> the Plex and Jellyfin "Watched on" rows into one.

Scope: only what changed today (`git diff 5d84817~1 7d9ebca -- src`, 52 files): Admin (Services, Users, Email, setup
guide), Join, Login and reset, the account menu, Change password and password strength, the weak/temporary password
gate, the user setup guide and popular picks, Home (pinned collections, Watched on Plex/Jellyfin), Collections' pin
button, More like this, and the tracking-panel tweaks.

How: four passes over the diff (impeccable critique, impeccable audit + Web Interface Guidelines, React best practices,
Emil Kowalski's design-engineering review), merged and de-duplicated, with the serious ones checked against the code;
plus a walk through the signed-out flows in the preview at desktop and 375px. Signed-in flows weren't walked: the
preview's session ended partway through.

## Bugs (fix first)

| # | Where | What goes wrong | Fix |
|---|---|---|---|
| 1 | `pages/Admin.tsx:35`, `AdminSetup.tsx:58`, `lib/roles.ts` | **Opening or reloading `/admin` or `/admin/setup` sends admins to Home.** While sign-in is still being restored, `useRole` says "not loading, member", so the page redirects. Seen in the preview. | `loading` should also be true while auth is loading. |
| 2 | `lib/onboarding.ts:98-100` | **An existing user can be sent to the setup guide.** If the library fails to load, it looks empty (`allItems = []`, not loading), and every account from before today has no onboarding record, so the redirect fires. | Also require no error (or `fresh`) from `useItems`. |
| 3 | `pages/Join.tsx:166-188` | **"Choose a password" labels the Show button, not the field.** The button is inside the `<label>` before the input: clicking the label toggles Show, and the password field has no name for screen readers. The strength text is part of the label too. | `htmlFor`/`id`, Show button outside the label, strength line via `aria-describedby` (as Settings → Account does). Same strength-in-label issue in `NewPasswordGate.tsx` and `ResetPassword.tsx`. |
| 4 | `components/AdminPeople.tsx:346` | **Add account accepts an 8-character temporary password** while the rule everywhere else is 12. | Use `PASSWORD_MIN`, an inline error and `PasswordStrength`. |
| 5 | `components/AdminPeople.tsx:456-470, 608-635` | **Disable account and Transfer ownership: errors hide behind the dialog**, there's no busy state, and the confirm can be pressed twice. | Pass busy and error into the dialog, or close it on confirm. |
| 6 | `components/AdminPeople.tsx:381-382` | **"Copy link" fails in Safari**: the copy happens after a network call, outside the click. | Make the link before the click, or copy with a `ClipboardItem` holding a promise. |
| 7 | `pages/Login.tsx:121-124` | **Sign-up can't recover if the sign-in after it fails**: trying again says the account exists. Join already handles this. | Copy Join's `made` handling: switch to sign-in with the email filled in. |
| 8 | `pages/Login.tsx:40-51, 149-157` | **Sign-in header jumps once the sign-up mode loads**; with `?mode=sign-up` the sign-up form shows under "Sign in"; if the check fails, people are told "invite only". | Work the mode out during render, hold the header until it's known, and treat an error as unknown. |
| 9 | `NewPasswordGate.tsx:32-35`, `ResetPassword.tsx:94-97` | **Can get stuck on "choose a new password"**: if clearing the flag fails after the password changed, the gate comes back and the same password is then refused. | Check the error and retry or show it. |
| 10 | `NewPasswordGate.tsx`, migration `20270115000000_people.sql` | **The temporary-password rule is only enforced in the browser**: people can clear `must_change_password` on their own profile without changing it. (Roles are guarded properly; this flag isn't.) | Clear it server-side, or guard the column like `guard_role`. |
| 11 | `NewPasswordGate.tsx:38-47, 89-97` | **Wrong reason on another device**: why a password is weak is kept in this tab only, so elsewhere a weak-password user is told they "signed in with a temporary password". | Store the reason (`weak`/`temporary`) with the flag, or use neutral copy. |
| 12 | `pages/Home.tsx:74-101` | **The empty Home's popular picks vanish after the first tap**: adding one title makes the library non-empty and Home switches layout. | Keep the picks for the rest of the visit (as Welcome does), or show them as a row on the normal Home. |
| 13 | `Home.tsx:93-98`, `Welcome.tsx:307-312` | **"Popular picks" heading over nothing** when the list is empty (books only, no keys, or a failed fetch). | Move the heading into `PopularPicks`. |
| 14 | `pages/Welcome.tsx:94-102` | **Setup guide: no feedback while saving**, and Finish leaves even if the save failed, so the guide can come back. | Pending state on the buttons; leave only on success. |
| 15 | `lib/onboarding.ts:67-77` | **Guide progress can be lost**: overlapping saves each write the whole record, and a failed save's rollback wipes newer changes. | Save one at a time (like profile writes). |
| 16 | `components/AccountMenu.tsx:29, 119-126` | **Account menu stays open** when you pick the page you're already on. | Close on item click. |
| 17 | `components/TitleExtras.tsx:156-159, 186-187` | **More like this**: paging away mid-add loses the "Adding…/Added" state; on a new title the old page shows for a moment. | Lift `useAddSimilar` into `MoreLikeThis`; key it by title. |
| 18 | `components/PasswordStrength.tsx:24-47` | **Strength shows the old result for a moment** after editing (e.g. "Strong" for a now-weak password). | Clear the result when the password changes. |
| 19 | `components/AdminPeople.tsx:581-596` | **Remove account with no email**: the confirm is enabled with nothing typed. Rare (everyone signs up with an email). | Confirm with the name or "remove" when there's no email. |
| 20 | `lib/password.ts:57` | **No timeout on the breach check**: on a slow network the submit spinner can run forever. | `AbortSignal.timeout(4000)`, a timeout counts as "not known". |

## Accessibility and keyboard

- **The "Who can join" radios save on every arrow key** and disable themselves while saving, which drops focus
  (`AdminPeople.tsx:182-188`). Ignore input while saving instead of disabling, or save on an explicit action.
- **Buttons that disable after a tap drop keyboard focus** (popular picks, More like this "Add"). Use `aria-disabled`.
- **Focus is lost when inline forms close** (key forms, Add account, invite Done, Change password, setup guide save).
  Return focus to the opening button or the success message.
- **Errors aren't announced** in Admin Services, Users and the setup guide: add `role="alert"`. Password errors sit at
  the bottom of the form instead of under the field (Join, gate, Change password).
- **"Remove for good" is white on light red in dark mode** (about 3:1).
- **The strength line re-announces while typing**: announce only when the band changes.
- **Pin button says "Unpin from Home, pressed"**: drop `aria-pressed` (the label already changes).
- **Account menu**: the email block sits inside `role="menu"`; dividers should be `role="separator"`.
- **Long emails overflow at 375px** in Users rows, invite rows, the remove confirm label, Join and the gate.
- **Login has no visible h1** (the visible "Sign in" is an h2 under a hidden h1), unlike the forgot-password view.
- Small touch targets: GuideReturn (32px) and FinishSetupCard's Continue (36px).

## Flow and copy

- **A new owner isn't pointed to the admin setup guide** from the user guide's Done step, so games, books and prices
  can stay unset. Add a "Next: set up games, books and prices" link for admins.
- **Pinned collections go last on Home** and an empty one shows nothing, so pinning can look like it did nothing.
  Consider placing them after Continue, and a toast on pin ("Pinned. It shows on Home once it has titles").
- **Empty Home has three competing calls to action** (Finish setup, Search, Bring your library). Hide the Finish setup
  card there.
- **Admin setup guide's "Do it later"** jumps to the Who can join step rather than leaving.
- **Invites while joining is Closed**: the warning only shows after a link is made.
- **Invite rows show name, note and role** that the UI can't set (every link is a Member invite).
- **Admin → Services mixes two key flows** (Set up leaves for the guide, Replace opens inline), and **Remove saved key /
  Cancel invite** have no confirmation or undo.
- **Join while signed in** says to sign out but offers no button; the check error says "Reload" with no Retry.
- **Change password checks the slow things first** and turns any sign-in error into "That isn't your current
  password". Check the current password first and map only wrong-credentials to that message.
- **"Run the setup guide again"** resets tracked types too, and sits under the version number.
- Smaller copy: "Testing" → "Testing…"; the Done summary chains "and" (use a list format); "Manage" doesn't change
  when open; the `/` search tip shows on phones; Admin → Email names Supabase with no next step.
- With Plex and Jellyfin both linked, Home shows two "Watched on" rows. Fine for now; could merge later.

## Performance and code

- Every sign-in now loads zxcvbn (~1 MB) and makes a breach-check call in the background. Consider checking only when
  Supabase reports a weak password or the length rule fails.
- Transfer ownership refetches everything (`invalidateQueries()` with no key): invalidate the role and admin queries.
- Password checks run one after another (zxcvbn, then the breach check): run them together.
- `useSaveOnboarding` and `useCountForGuide` return a new function each render (used in effect deps): `useCallback`.
- `useAddSimilar` and Home's pinned rows rebuild maps of the whole library every render: memoise.
- Changing "Who can join" doesn't refresh the sign-up mode query; onboarding progress never refetches within a session;
  the guide redirect's "done" ref survives switching accounts in one tab.
- Undo in `addSimilar.ts` deletes by title only (row-level security covers it; add the user filter anyway).

## Motion (Emil review)

| Before | After | Why |
|---|---|---|
| `buttonClass` / `primaryButtonClass` (every new admin, guide and password screen): no press state | `transition-transform duration-150 active:scale-[0.97]` | Submit, Continue and Test-and-save give no feedback on press. |
| Login, Join and gate submit buttons: `hover:brightness` only | add `active:scale-[0.97]` with a transform transition | Same. |
| More like this arrows and Welcome type cards: `transition-colors` with `active:scale-*` | include `transform` in the transition | The press scale snaps instead of easing. |
| `.slide-in-*` under reduced motion: `animation: none` | 150ms opacity-only fade | Reduced motion means gentler, not none; the fade still shows the set changed. |
| Account menu `.pop-in` | keep; skip it when opened by keyboard | Curve, duration and origin are right; keyboard-opened menus shouldn't animate. |
| FinishSetupCard Dismiss: vanishes | 150ms fade + `scale(.98)` exit | Rare action, can afford a soft exit. |
| Login tablist appears once the mode loads | reserve its height | A layout jump on first paint looks broken. |

## Seen in the preview

- Signed-out flows all behave: sign-in, a bad invite link ("Can't use this invite"), an expired reset link, and
  `/welcome` sending signed-out visitors to sign-in. No horizontal scroll at 375px.
- Finding 1 above (Admin deep links) was seen directly.
- The preview's session ended at the token's expiry (20:11 UTC) and the refresh didn't keep it signed in; just before,
  function calls were getting 401s while database reads still worked. Couldn't tell why from here: worth watching for
  on the live site.

## Signed-in walk (Dec 8, 2026, after signing in again)

Walked at the pane's phone width (534px) and at 375px; nothing saved or changed except what's noted.

**Works as built:**
- Account menu: opens, shows email and role, Escape closes it and returns focus to the button; Settings and Admin
  links go to the right places.
- Home: "Watched on Jellyfin" shows live (Street Fighter, Furious) with Add and Dismiss; "More…" opens the Jellyfin
  import page. Pinned rows were checked earlier today (pinned Waitlist showed as a row, then unpinned).
- Settings → Account: role shown, Change password opens with focus in Current password, the strength line flags
  "password1234" as too easy to guess, and an empty current password is caught. Not submitted.
- Admin → Services: all 8 services load with their status; TMDB's Test answered "Working. Found The Matrix (1999)".
- Admin → Users: Who can join, both people listed; Manage opens reset link, role (needs an explicit "Change role"
  press) and Disable/Remove. Remove's confirm stays disabled until the email is typed. Cancelled, nothing changed.
- Admin → Email: copy reads clearly.
- Admin setup guide: steps through, focus moves to each heading, finished services show "Set up already. Working."
- Title page: tracking box reads "Last watched S02E01"; More like this pages forward and wraps after page 3, with
  focus kept on the arrow.
- No horizontal scroll at 375px on the title page or Admin → Users; no new console errors.

**New findings:**

| # | Where | What | Fix |
|---|---|---|---|
| 21 | `pages/AdminSetup.tsx` (intro) | With all 8 services already set up, the intro still says "About 20 minutes for all of them" and leads with "Set up everything". | When everything is set up: "Everything's set up" with "Review them" and "Back to Admin". |
| 22 | `components/AdminServices.tsx` | Eight buttons all named "Test" (and several "Replace key"): a screen reader can't tell which service each belongs to. | `aria-label="Test TMDB"` etc., or `aria-describedby` pointing at the service name. |
| 23 | `pages/SettingsAccount.tsx` | Confirmed: Cancel drops focus to the page, and "Enter your current password." neither moves focus to that field nor marks it invalid. | Already in the accessibility list; seen live. |
| 24 | `components/AdminPeople.tsx` | Confirmed: "Keep the account" drops focus to the page; opening Remove leaves focus on the Remove button instead of the confirm field. | Focus the confirm field on open, return to Remove account on cancel. |
| 25 | `pages/Welcome.tsx:59-69` | Just visiting `/welcome` restarts a finished guide (and creates progress for accounts that never had any), so "Run the setup guide again" isn't the only way to reset it; a stray link or back-navigation does it too. Not opened on the real account for that reason. | Only restart from the explicit "Run the setup guide again" (e.g. `?restart=1`). |
| 26 | `_shared/jellyfinApi.ts` `recentlyWatched` | The prompt only looks at the 60 most recently played episodes, so on a busy server a show watched a while back (e.g. "Tires", in the import list) doesn't appear even when there's room in the row. By design for "recent", but the window is small. | Raise the episode window (e.g. 200), or page until 5 new titles are found. |

**Not walked:** the user setup guide (would reset your saved progress, see #25), Join with a real invite, the
weak-password screen at sign-in, and saving a password change. None of these has had a real end-to-end try yet;
they need a throwaway account (a fresh invite from Admin → Users) to test without touching yours.
