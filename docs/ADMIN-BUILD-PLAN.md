# Admin build plan

How to build [ONBOARDING-ADMIN.md](ONBOARDING-ADMIN.md) on today's hosted site (Supabase), in stages that each ship
on their own. Written Dec 8, 2026. Every database migration and Edge Function deploy waits for a yes, as usual.

## Ground rules

- **Server logic apart from Supabase where it's cheap.** Role checks, encryption, the service checks and the
  invite rules go in plain modules under `supabase/functions/_shared/admin/` that take their data access as
  arguments, so the 1.0 SQLite server can reuse them. Supabase-only calls (`auth.admin.*`) stay in thin wrappers.
- **No new Supabase-only features**: no Vault for keys, no Realtime, no Storage.
- **Every admin action is checked on the server** against the caller's role. The browser only hides what the role
  can't use.
- **Keys never come back to the browser**, not even to the Owner: only `last4`, status and dates.

## What exists to build on

- `profiles` (one row per account), the `handle_new_user` trigger, and `requireUser()` in `_shared/http.ts`.
- `secret(name)` in `_shared/http.ts` reads environment variables; about 30 call sites in 13 files read keys this
  way (`secret()`, `env()`, `Deno.env.get`).
- The `status` function already checks every outside service and sorts the result into ok, limited, refused,
  error and off. Its checks become the Services page's **Test**.
- Supabase's admin API covers the People actions: `createUser`, `deleteUser`, `updateUserById` with
  `ban_duration` (disable), and `generateLink({ type: 'recovery' })` (a reset link to copy, no email needed).
- Settings already has tabs-as-sections, toggles, rows and the Status panel to borrow the look from.

## Stage 1: Roles and the empty Admin area

**Database** (one migration):
- `profiles.role`: `owner | admin | people_manager | member`, default `member`. Only the server can change it (a
  trigger rejects changes to `role` from anyone but the service role).
- Set your account to `owner` in the same migration (by user id, looked up from your email at deploy time, not
  written into the file).
- A check that there is exactly one owner.

**Server:**
- `_shared/admin/roles.ts`: what each role may do (`can(role, 'services' | 'people.invite' | 'people.remove' |
  'roles' | …)`) and `requireRole(req, permission)` built on `requireUser`.
- An `admin` Edge Function with one action for now: `me` → the caller's role and permissions.

**App:**
- The role in the auth context (`useAuth().role`), read from `profiles`.
- `/admin` route with tabs **Services**, **Users**, **Email** (Jobs later). Members are sent to Home.
- **Admin** in the sidebar and the phone More sheet, above Settings, only for roles that can use it. A dot appears
  later when something needs attention (stage 2).

**Done when:** you see Admin, an invited test account doesn't, and the `admin` function refuses that account.

## Stage 2: Services (keys in the database)

**Database:**
- `app_secrets (name primary key, ciphertext, iv, last4, saved_at, saved_by, checked_at, state, detail, expires_at)`,
  with row-level security on and no policies, so only the server can read it.
- `app_settings (key primary key, value jsonb)` for non-secret settings (sign-up mode, setup progress, TMDB
  "use built-in"). Readable by signed-in users where it's harmless (sign-up mode), writable only by the server.

**Server:**
- `APP_SECRET`: a new Supabase secret, 32 random bytes, set once from Terminal (the value never shown).
- `_shared/admin/crypto.ts`: AES-GCM encrypt and decrypt with Web Crypto (works the same in Deno on the 1.0 server).
- `secret(name)` becomes `await key(name)`: the saved key from `app_secrets` if there is one, else the environment
  variable (so nothing breaks while keys move over), cached in memory for 5 minutes. The ~30 call sites change to
  `await`; most are already inside async handlers. TMDB: own key if saved, else the built-in one
  (`TMDB_READ_TOKEN`).
- Admin actions: `services.list` (status of each service, no values), `services.test` (runs that service's check
  from `status`), `services.save` (tests the new key first and saves only if it works, with plain-words errors per
  service, e.g. "That looks like the API key, not the Read Access Token"), `services.clear` (TMDB: back to built-in).
- Hardcover: read the token's expiry from its API when saved; Services warns two weeks before.

**App:**
- Admin → Services: rows grouped as in the draft (status, last checked, `••••last4`, Set up / Replace key / Test).
- "Not set up yet" states where a service is missing: Search (per type), title pages (scores, prices), with a link to
  Admin → Services for roles that can use it.

**Moving the hosted site over:** once deployed, paste each key into Admin → Services (each is tested on save), then
remove the old Supabase secrets one by one. Until then nothing changes, thanks to the fallback.

**Done when:** every service shows its real status, a key saved from Admin is used by the app, and a wrong key is
refused with a clear message.

## Stage 3: The setup guide

**App:**
- `/admin/setup`: full-page guide outside the normal layout. Welcome, the eight service steps, Who can join, (Email
  on self-hosted), Done. Steps rail on the left, step count on phones.
- Step content lives in one data file (`src/lib/setupSteps.ts`): title, what it powers, cost and time, numbered
  steps with links, fields and their checks. Services' **Set up** opens the same step on its own.
- Progress saved in `app_settings` (`setup: { step, skipped, finishedAt }`); a "Finish setting up (3 of 8)" banner
  on Admin until done.

**Pictures:** dropped (Dec 8, 2026): they'd need throwaway accounts at the services. The steps use direct links
instead.

**Done when:** a fresh run of the guide on a test install sets up every service, and skipping leaves the right
"not set up" states.

**As built (Dec 8, 2026):** `/admin/setup` with Welcome, the eight services and Done. A step counts as done when its
service has a key (so nothing extra is stored on the server); skipped steps and "finished" are kept on the device,
since there's no `app_settings` table yet. **Who can join** joins the guide with stage 4. No pictures (decided
against).

## Stage 4: People

**Database:**
- `invites (id, token_hash, email, name, note, role, created_by, created_at, expires_at, used_at, used_by,
  cancelled_at)`. Only the hash of the token is stored.
- `app_settings.signup`: `invite_only` (default) | `open` | `closed`.
- `profiles.must_change_password` (for accounts an admin adds directly).

**Supabase setting:** turn off public sign-up (`enable_signup = false`), so accounts can only be made through On
Deck's own function, which enforces the sign-up mode.

**Server** (admin actions, each checked against the role):
- `people.list`: accounts with name, email, role, joined, last sign-in, disabled, title count (a count only; no
  library data), plus pending invites.
- `people.invite` → a link with a one-time token, 7 days, optional name, email, note and role (Member, or People
  manager when the Owner or an Admin makes it).
- `people.cancelInvite`, `people.add` (temporary password, `must_change_password`), `people.resetLink` (a recovery
  link to copy), `people.disable` / `people.enable` (ban and lift it, and sign them out), `people.remove`
  (`deleteUser`; their data goes with it through the existing cascades; needs the email typed back),
  `people.setRole`, `people.transferOwnership` (Owner only).
- A public `join` function: `invite.check` (token → inviter's name, note, email) and `invite.accept` (creates the
  account with the given role, marks the invite used, signs them in). With sign-up `open`, `join` creates accounts
  without an invite.

**App:**
- Admin → Users: who can join, Invite someone, Add account directly, the list with a ⋯ menu per row showing only
  the actions the caller's role allows, and confirmations as in the draft.
- `/join/:token`: Create your account, with the inviter's name and note. Then the user onboarding (or Home, until
  that's built).
- Sign-in page: **Create an account** only when sign-up is open; "Forgot password?" unchanged on the hosted site.
- First sign-in with `must_change_password`: **Choose a new password** before anything else.

**Done when:** you can invite a test account, it joins with the note shown, and you can reset, disable, re-enable
and remove it; a User manager sees only their actions; a member gets nothing from the `admin` function.

**As built (Dec 8, 2026):** as planned, with a **Manage** panel per row instead of a ⋯ menu, and invite tokens also
kept encrypted (APP_SECRET) so a pending invite's link can be copied again. Sign-up on the site goes through `join`;
Supabase's own "Allow new users to sign up" is turned off in its dashboard after the deploy. The setup guide's
**Who can join** step followed the same day (1741602).

**To do: sort and filter Users (added Dec 8, 2026).** The list is one long column today; with more than a handful
of people it needs to be searchable and arrangeable.
- **Sort by:** name, role, joined, number of titles, last sign-in, last activity (newest or oldest first).
- **Filter by:** role (Owner, Admin, People manager, Member), status (active, disabled, must change password),
  joined (in the last 7 / 30 / 90 days), last sign-in or last activity (within, or not since, 30 / 90 days, or
  never), and has no titles yet. Plus a search box for name or email.
- **Data:** `people.list` already returns role, joined, last sign-in, disabled and the title count. **Last
  activity** is new: the latest `user_items.last_activity_at` per account (a count-style aggregate like
  `people_title_counts`, so still no library data leaves the database). Must-change-password comes from
  `profiles`.
- **App:** a toolbar above the list in the Library's style (search, Sort menu, Filters with chips), the choice kept
  in the URL so it survives a reload; an empty-result state with "Clear filters"; on phones Sort and Filters in
  one panel, as the Library does. Pending invites stay in their own section, unfiltered.
- **Each row** also shows last activity as relative time (`ago`), next to last sign-in.

## Stage 5: Email (mostly at 1.0)

Decided: the hosted site keeps Supabase's built-in email until 1.0. So now:
- Admin → Email shows "Using copy-a-link" and, on the hosted site, a note that account emails come from Supabase.
- The SMTP settings form, presets, test email and `sendEmail()` are built with the 1.0 server, where On Deck sends
  its own mail.

**As built (Dec 8, 2026):** the Email tab says copy-a-link is in use (with a link to Users), that "Forgot password?"
emails come from Supabase, and that On Deck's own email comes with the self-hosted version.

## At 1.0 (self-hosted server)

Decided (Dec 8, 2026): SQLite and one Deno server replace Supabase, for self-hosted installs and the hosted site
alike, so there's one backend to maintain.

Built with the SQLite move, reusing the `_shared/admin/` modules:
- **First launch**: "Create the admin account" while there are no accounts; the server refuses it afterwards.
- **Owner lockout recovery**: `ondeck reset-owner-password` in the container.
- **Email**: SMTP settings, presets (Gmail, iCloud, domain services, other), test email, invite and reset emails.
- **Jobs** tab.
- LAN addresses allowed for connections (already noted in the self-host plan).
- **Updates (requested Dec 8, 2026):** On Deck must keep telling people when there's something newer, and
  upgrading must keep everything in place.
  - **Users:** the "A new version of On Deck is ready / Reload" toast (`src/lib/pwaUpdate.ts`) keeps working. The
    container serves the service worker the same way, so after the admin upgrades, everyone's open app offers to
    reload.
  - **The admin:** the server checks once a day for a newer release (GitHub releases for the image), and Admin shows
    "On Deck 1.3 is available" with the release notes and how to upgrade. It can be turned off, and it sends nothing
    about the install, just a plain request for the latest version number.
  - **In-place upgrades:** pulling the new image and recreating the container keeps every account, library, setting
    and key. All data lives in the one mounted volume (the SQLite file and the generated secrets). On start, the
    server backs up the database file, then runs any pending migrations itself; if a migration fails, it restores
    the backup and keeps running the old schema, with the error shown in Admin. Downgrades refuse a newer database
    rather than damage it. Works the same with Watchtower and similar auto-updaters.
  - **How a release goes out:** nothing is pushed to anyone's server; each install pulls. A version tag on `main`
    (`v1.3.0`; semantic versioning: patch = fixes, minor = features, major = something the admin must act on)
    starts a GitHub Actions workflow that builds the one image for amd64 and arm64, publishes it to GitHub's
    registry as `1.3.0`, `1.3` and `latest`, and creates the GitHub Release with its notes. That release is what the
    daily check reads. The hosted site can deploy from the same tag, so both run the same code.
  - **"Update now" (decided Dec 8, 2026): a signed in-app update, with the command as the fallback.** No Docker
    socket: mounting it would give the container control of the whole host, which single apps like ours don't do
    (Seerr, Radarr, Immich and Nextcloud's own image only notify; Discourse and WordPress update their own code
    inside the container, which is the model here).
    - **How it works:** the image holds a small fixed launcher and the Deno runtime; the app itself (server code and
      the built web app) can also live in the data volume. "Update now" in Admin downloads the new release's app
      bundle, checks its signature against the public key built into the image (an unsigned or altered bundle is
      refused), backs up the database, swaps the bundle in, restarts the server process (not the container) and
      checks it answers. If the check fails, it puts back the previous bundle and the database backup and shows the
      error in Admin. The last good bundle is kept for a manual "Roll back".
    - **Which code runs:** the launcher runs whichever is newer, the bundle built into the image or the one in the
      volume, so pulling a newer image always wins and an old volume can't hold an upgrade back.
    - **When the button can't be used:** a release that needs a newer Deno or base image (or is a major version)
      is marked as image-only in its release notes. Admin then shows the copy-paste upgrade command
      (`docker compose pull && docker compose up -d`, or `docker pull` + recreate) instead of the button. The same
      command is always shown under the button for people who prefer it, and on Unraid, TrueNAS or Synology Admin
      points to the platform's own update button.
    - **Release flow additions:** the tag workflow also builds the app bundle, signs it with a key kept only in the
      repository's Actions secrets (the matching public key ships in the image), and attaches the bundle, its
      signature and the minimum image version it needs to the GitHub Release. The daily check reads that.
    - **Only the admin** sees or can press it; it can be turned off (notify only) in Admin.
## Order and size

| Stage | Depends on | Size | Ships |
|---|---|---|---|
| 1. Roles and Admin area | — | Small | One migration, one new function, nav and route |
| 2. Services | 1 | Large (touches every key read) | Two tables, `APP_SECRET`, most functions redeployed |
| 3. Setup guide | 2 | Medium | App only |
| 4. People | 1 | Large | Migration, Supabase auth setting, two functions, three screens |
| 5. Email (hosted part) | 1 | Small | App only |

Stages 2 and 4 don't depend on each other, so either can come first after stage 1. Suggested: 1 → 2 → 3, since
the keys are the reason for the Admin area, then 4.

## Risks to watch

- **Stage 2 touches every function.** Ship the fallback first and move keys one at a time; check the Status panel
  after each.
- **Turning off public sign-up** must happen in the same release as the `join` function, or nobody can join.
- **The `role` column**: a bug in the trigger could let someone promote themselves. Test it with a member account
  trying to update its own role directly through the API.
- **`APP_SECRET` lost means saved keys can't be read.** The env-variable fallback still works, and keys can be
  re-entered; note this in API-KEYS.md.
