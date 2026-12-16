# Self-hosting On Deck: staged plan

Decided Dec 15, 2026: **two versions, one codebase.**

- **Hosted** (the owner's own): GitHub Pages + Supabase, as today. Stays.
- **Self-host** (for everyone else): one Docker container (`container/`) that serves the same app and its own
  backend, with all data in one mounted volume. First test target: the owner's Synology NAS.

**Rule: a change to one version is mirrored to the other where relevant.** The way to make that cheap is to share
code, so most changes need no mirroring at all (see the map below). Each stage ends with a check and waits for a
go-ahead before the next starts.

## Mirror map

| Part | Shared? | Notes |
| --- | --- | --- |
| `src/` (the whole frontend) | **Shared**, one build per target | The self-host build differs only by `VITE_TARGET=selfhost` (base `/`, reads its backend address at run time from `/config.js`) and by which data driver is used. |
| Pure logic (`plexApply`, `password`, `filters`, …) | **Shared** | Already plain TypeScript. Keep it free of Supabase imports. |
| Edge Function handlers (`supabase/functions/*/index.ts`) | **Shared** | The self-host server runs the same files. Only `_shared/http.ts` (how a handler registers) and the data driver differ. |
| Database schema (`supabase/migrations/`) | **Shared source, two forms** | Postgres for hosted. Stage 2 adds the SQLite form; a migration is added to both. |
| Auth, REST, jobs | **Differs** | Hosted: Supabase (GoTrue, PostgREST, pg_cron). Self-host: the container's own server (Stage 2+). |
| Connection URL rules (`checkPublicUrl`) | **Differs on purpose** | Hosted blocks home-network and http addresses (cloud SSRF guard). Self-host allows them (Stage 5). |
| Deploy | **Differs** | Hosted: push to `main`, then `supabase functions deploy`. Self-host: version tag, then image. |

Checklist for any change: does it touch `supabase/`, `src/lib/supabase.ts`, `vite.config.ts` or `container/`? If so,
say in the commit how the other version is covered (or why it doesn't apply).

## The database: SQLite (decided)

SQLite plus one Deno server, as decided Nov 29 and confirmed Dec 8 (`docs/ADMIN-BUILD-PLAN.md` → At 1.0,
`docs/ROADMAP.md`). Other databases and sync engines were considered and set aside; that isn't reopened here. What
changed on Dec 15 is only that the hosted Supabase version stays too, so the two backends must not drift.

## How the code reaches the database: a data-access layer (decided Dec 15)

The usual way apps with both a hosted and a self-hosted edition do it: one data layer with two drivers. The app code
calls named operations (`library.list`, `items.update`, `auth.signIn`), never `supabase.from(...)` directly.

- **Hosted driver:** the same Supabase calls as today, moved behind the interface. Still a static site talking to
  Supabase from the browser: no new server to run, behaviour unchanged.
- **Self-host driver:** the browser calls the container's own small API; the container runs the SQLite queries.
- **Edge Functions** get the same treatment on the server: they call the data layer instead of `admin().from(...)`,
  so one handler runs on both (a Supabase implementation and a SQLite one).
- **Access rules** (today's Row Level Security, 19 tables) stay in Postgres for hosted. For SQLite they are written
  once, per operation, in server code.
- **Mirroring:** the operations are one TypeScript interface. A new query is added to the interface, so it can't be
  written for one driver and forgotten for the other (the build fails), and the shared test suite runs against both.

Cost, accepted: about 65 call sites in the app (38 table queries, 2 RPCs, 17 function calls, 10 auth calls) plus the
server-side queries in the functions move behind the layer, hosted included. Done in small steps, each one checked
against the running hosted app before the next.

## Stages

**Stage 1: the container shell** (built Dec 15, awaiting your check)
- `VITE_TARGET=selfhost` build (`npm run build:selfhost` → `dist-selfhost/`), same app, base `/`.
- `container/server.ts`: one Deno server. Serves the app (with the right caching), `/healthz`, a run-time
  `/config.js`, and hosts the Edge Function handlers at `/functions/v1/<name>`. On first start it generates the
  install secrets (`APP_SECRET`, `JOB_SECRET`, VAPID keys) into `/data/secrets.json`.
- `container/Dockerfile`, `docker-compose.example.yml`, Synology notes.
- Result: a container you can start and open. With no backend yet it runs the app in its sample-data preview mode.

**Stage 2: the data layer.** In order, each step checked before the next:
- 2a. The interface and the hosted driver: move the app's queries behind it, area by area (library, collections,
  history, settings…). No behaviour change; the hosted app is the test.
- 2b. The SQLite schema (from the 63 migrations, 19 tables) and migration runner with backup on start.
- 2c. The container's API and the SQLite driver, with the per-operation access rules, and the shared test suite
  running against both drivers.
- 2d. Accounts: sign-in, sessions, first-launch "create the admin account", password rules (already shared).
*Gate: after 2a, since it touches the hosted app.*

2a done (Dec 15): every data call in the app now goes through the interface (`src/lib/data/types.ts`) and the
hosted driver (`supabaseDriver.ts`): notifications, profile, shares, collections, history, push, library items,
prices, import skips, file import, backup, status, calendar feed, public share pages, the 17 function calls and
sign-in/session/password. Only `src/lib/data/` and `src/lib/supabase.ts` still touch Supabase, apart from three
leftovers to resolve in 2c: `titleSources.ts` reads the error class `FunctionsHttpError` (supabase-js) to turn a
function's error reply into a message, `AppShell.tsx` uses `isSupabaseConfigured`, and `ResetPassword.tsx` uses
`recoveryTokens` captured in `supabase.ts` (the hosted reset-link format). The hosted driver can't run against a
real database in tests, so it is checked by 40-odd recorded-call tests (each pins the exact Supabase calls an
operation makes) plus the running app; the SQLite driver (2c) gets the real contract tests.

**2b done (Dec 15): the SQLite schema and migration runner.** Files: `container/db/migrations/0001_baseline.sql`
(the end state of the 63 Postgres migrations, 21 tables), `container/db/migrate.ts` (open + migrate), `container/db/schema.ts`
(column kinds read from the declared types, for the 2c driver), and tests (`db_test.ts`, `drift_test.ts`). The server runs
the migrations on every start.
- Uses Deno's built-in `node:sqlite` (SQLite 3.54): no native download, works with the image's current permissions.
- Conventions: ids are UUID-v4 text generated in SQL; timestamps are ISO text in `toISOString()` shape; booleans are
  declared `BOOL_INT` (0/1) and JSON/array columns `JSON_TEXT`; enums are CHECKed text; foreign keys and WAL are switched
  on for every connection; `user_id` has no default, so the 2c API must supply it.
- Runner: numbered files, each in its own transaction; when something is pending and the database has data, an online
  backup is taken first (the newest 5 kept in `/data/backups`); a failing migration rolls back, keeps the backup and
  stops the server; a database from a newer version is refused.
- **Mirror rule in practice:** `drift_test.ts` fails if a column the hosted driver or the app's field lists name is missing
  from SQLite. A Postgres migration therefore needs a matching SQLite migration (`0002_…`) in the same change.
- No backfills: a self-hosted server starts empty; hosted data comes over through Settings > Your data (tested in 2c).
- `/data` must be on the NAS's own disk (a Docker volume or a normal shared folder), not an SMB / NFS mount: SQLite's WAL
  mode breaks on network shares.

**2c (in progress, Dec 15): the self-host data driver and API.** Built and tested, not yet committed:
- `container/data/sqlite.ts`: every operation of the data layer over SQLite, one driver per signed-in person. It does what
  Row Level Security does on the hosted side (queries are scoped to the person; a write that names an item or collection
  checks it is theirs), keeps the role and password-flag guards, and writes the history entries in the same transaction.
- `container/api.ts`: `POST /api/data` and `POST /api/public`. Only stores and methods the driver really has can be called
  (the list is read from the driver). Until 2d every data call answers "not signed in".
- `src/lib/data/remoteDriver.ts`: the browser side; forwards each call, so a new operation needs no change there.
- `container/data/contract_test.ts` (14 tests) and `container/api_test.ts` (3, browser driver through the API to SQLite).
- **Functions (done in five slices, Dec 15):** every database call of the 23 Edge Functions now goes through
  `supabase/functions/_shared/store.ts` (named operations; `storeSupabase.ts` is the hosted implementation, the same
  Supabase calls as before). Only `storeSupabase.ts` talks to Supabase's data API; `_shared/http.ts` still uses
  `auth.getUser` for sign-in (2d). `container/functionStore_test.ts` pins every hosted call. The container's SQLite
  implementation of this store (`setStore()` at start) is still to write, with the accounts operations in 2d.
  **The changed functions are committed but not deployed to the hosted project: that needs your go-ahead.**
- **2c finished (Dec 15):** `container/functionStore.ts` is the SQLite implementation of the function store, installed
  in `server.ts` with `setStore()`; 11 contract tests in `functionStore_contract_test.ts` run every operation against
  SQLite. A real function (`join`, `calendar`) answered from SQLite in a live run. Making accounts with a password,
  reset links and turning an account off throw `accounts_not_ready` until 2d. The app no longer imports Supabase
  outside the hosted driver and `supabase.ts` (`functionError` reads the error's `context`; the reset-link tokens come
  from `auth.pendingRecovery()`).
- **Found by those tests:** the baseline lacked `app_secrets.last4` and `invites.role` (both added to `0001`, which
  has not shipped). The drift test only checked columns the *app* reads; the function-side columns are covered by the
  contract tests, so a function that starts using a new column needs a contract test line too.
- Still to do from 2c: the hosted-export to self-host-import round trip (needs sign-in, so it is done in 2d). The Docker
  image still hasn't been built (no daemon here); the Dockerfile now also copies `src/lib/data/types.ts`.

**Kept in code, not in the schema (so none is lost):**
- `log_history` (the history entries a status change writes) moves into the SQLite driver's write transaction in 2c. Its
  steps depend on order, which SQLite triggers don't guarantee. Logic kept in two forms (hosted: trigger; self-host: driver).
- 2c `items.update` reads `updated_at, last_activity_at, started_at, completed_at, stalled_at` back with a separate SELECT,
  because `RETURNING` doesn't see changes made by triggers. (The `updated_at` and `last_activity_at` triggers are in SQL.)
- Role and password-flag guards (`guard_role`, `guard_password_flag`) become checks in the container's API (2c);
  `clear_password_flag` becomes part of the password-change code (2d).
- `get_shared_list`, `get_share_info` (public share pages), `people_title_counts`, `end_sessions`, `transfer_ownership`:
  queries in the driver (2c).
- The jobs schema (pg_cron, pg_net) and the key-shop trigger: the Stage 3 scheduler. Row Level Security: per-operation checks
  in the API (2c). Sessions and reset tokens: migration `0002` in 2d.

**Server-side half still open (decide at 2c):** the 23 Edge Functions still use Supabase's client directly
(`admin().from(...)`). They need the same layer on the server before the container can run them over SQLite; that
is part of 2c, not 2a.

**Stage 3: functions running for real.** Wire the 23 handlers to the new data client; the `daily` job and the other
schedules run from an in-process scheduler (replacing pg_cron and the GitHub workflows).

**Stage 4: the admin parts.** Admin → Services keys, install-generated secrets in use, email (SMTP), invites and
reset emails, web push.

**Stage 5: connections and prices.** LAN and http addresses for Plex/Jellyfin/Seerr (hosted keeps the guard),
gg.deals called directly (decided Dec 13), nothing assumed to be reachable from the cloud.

**Stage 6: release pipeline and updates.** Tag → multi-arch image on GHCR + GitHub Release, update notices,
backup and migrate on start, the signed "Update now" (see `docs/ADMIN-BUILD-PLAN.md` → At 1.0).

**Stage 7: your Synology test, then docs.** Install guide for Synology Container Manager, backup and restore notes,
a pass over the mirror map.

(`selfhost/` in the working copy is the owner's private scratch folder, excluded from git: the Jellyfin proxy notes and mocks. The container code lives in `container/`.)

## Running Stage 1

```
npm run build:selfhost
deno run -A container/server.ts          # http://localhost:8080
```

or, with Docker: see `container/docker-compose.example.yml`.

## Stage 2d: accounts (built Dec 15; not yet pushed when written)

- **Passwords:** PBKDF2-SHA256, 600,000 rounds, per-password salt, stored as `pbkdf2-sha256$rounds$salt$hash` so the
  rounds can be raised later. An unknown email costs the same time as a wrong password.
- **Sessions:** a random 32-byte token in an HttpOnly, SameSite=Lax cookie (Secure behind https); only its SHA-256 is
  stored (`sessions`, migration `0002_accounts.sql`). 30 days from last use. Changing a password signs out the other
  devices; disabling an account ends all of its sessions.
- **Changes need the site's own origin:** a POST whose `Origin` isn't this server (or `ALLOWED_ORIGINS`) is treated as
  signed out, for the data API, the functions and the auth routes alike.
- **First launch:** while there are no accounts the sign-in page becomes "Create the owner account"
  (`/api/auth/setup`, closed for good once an account exists; two at once can't both win).
- **Reset links, no email:** an admin makes a one-hour, single-use link (Admin → People); it opens the app's reset page
  with `token_hash`, and `/api/auth/recover` turns it into a sign-in. The sign-in page says so instead of offering email.
- **Functions:** `requireUser` asks `setAuthenticator()` (the container's cookie check) when one is set; hosted never
  sets it and still verifies Supabase's token, unchanged.
- **Browser:** `src/lib/data/remoteAuth.ts` (auth + function calls); `data/index.ts` uses it when the page is a
  self-host build with no Supabase configured.
- **Mirror:** hosted sign-in is untouched (Supabase Auth). The only shared code that changed is `_shared/http.ts`
  (an unused-on-hosted hook) and the Login page (first-run and admin-reset wording only appear when the driver says so).
- **First run order (tested in the built image, Dec 2026):** after "Create the owner account" the owner lands on the admin
  guide (`/admin/setup?first=1`: the outside-service keys, then who can join), and its Done step hands on to their own
  library guide (`/welcome`). Leaving early does the same. Hosted never takes this path (its owner already set up). There
  is no built-in TMDB key on a self-hosted install, so Movies and TV is a key to add like the others.
- **HTTPS and the service worker:** browsers only allow service workers on https or `localhost`. Over plain
  `http://<nas-ip>:8080` the app works but has no offline cache, home-screen install or push (the code skips the worker
  quietly). Put https in front (the nginx and Cloudflare route above) to get them. Say so in the README at Stage 6.
- **Hosted export → self-host import (tested):** `container/roundtrip.spec.ts` runs the app's real import and export
  (`src/lib/backup.ts`) against the SQLite driver with a hosted-shaped backup: tracking fields, history, hand-picked
  collections and settings arrive, export back out matches, a second import adds nothing, and a title whose source has
  no key on the server is listed with "Game search isn't set up on this server yet" rather than a vague failure. The
  new server needs its keys (the first-run admin guide) before an import can fetch titles. It found one driver bug:
  the SQLite driver's `INSERT OR IGNORE` also dropped rows the table rejects (a bad priority, say) without any error;
  it now skips only duplicates, as hosted does (contract test added).
- **Locked out of a self-hosted server:** `docker exec on-deck ondeck users | reset <email> [--url <address>] | enable
  <email>` (`container/cli.ts`, the `ondeck` command in the image). `reset` prints a one-hour, single-use link; the server
  can stay up. Tested against a running container.
- **Deeper local pass (Dec 2026, Docker image on ARM):** with titles seeded straight into SQLite, the owner walked the home
  page, library, title pages (marking episodes, rating, favourite), collections, Logbook, calendar, Settings and Admin;
  invite, join (single use), a second account's isolation, disable and enable, reset link, remove; the calendar feed and a
  public share link without signing in. It found and fixed: the `daily` job couldn't call its sibling functions (they were
  addressed through `SUPABASE_URL`; the container now sets `FUNCTIONS_BASE_URL` to itself); Admin called TMDB "Built in"
  with no key behind it; and the calendar subscription link and event links pointed at the Supabase / hosted site.
- **Scheduler (built):** `container/scheduler.ts` ticks once a minute and starts what is due, judged from `job_runs`, so a
  restart doesn't repeat work and a server that was off catches up. `daily` runs every 3 hours (it calls the function over
  HTTP with the server's `JOB_SECRET`); key-shop prices (`container/keyshop.ts`, the in-process twin of
  `scripts/keyshop-prices.mjs`) every 6 hours, and are skipped quietly until a gg.deals key is saved. A failed run is
  retried after a third of its interval. `SCHEDULER=off` turns it off. Checked in the image: first run a minute after
  start, once only across a restart. Tests: `container/scheduler_test.ts`.
- **Fixed after that pass:** a self-hosted password change now needs the current password unless the sign-in is under ten
  minutes old (a reset link) or the account was told to choose a new password. The image shows its build in Settings when
  given it: `docker build -f container/Dockerfile --build-arg ONDECK_BUILD=0.$(git rev-list --count HEAD) --build-arg
  ONDECK_BUILD_DATE=$(git log -1 --format=%cs) --build-arg ONDECK_SHA=$(git rev-parse --short HEAD) -t on-deck .`;
  without them it says "dev". Stage 6's release build will pass these.
- **Release workflow (written, not yet run):** `.github/workflows/release.yml`. Pushing a tag like `v1.0.0` (it must be on
  `main`) runs the checks (format, lint, app tests, typecheck, container tests), builds the image for `linux/amd64` and
  `linux/arm64`, publishes `ghcr.io/tulosi/on-deck` as `1.0.0`, `1.0` and `latest` (a tag with a suffix such as
  `v1.0.0-rc1` is a pre-release with only its own tag), and creates the GitHub Release with generated notes and the upgrade
  command. The tag's version also becomes the build shown in Settings. The Intel/AMD image was built and started under
  emulation on the ARM Mac (sign-up, data API and the `ondeck` command all answered), which is not the same as the NAS.
  Before the first release: make the package public once (repo → Packages → on-deck → settings → visibility). 
- **Update check (built):** once a day (and on "Check now") the server asks GitHub's latest-release address for the newest
  release (`supabase/functions/_shared/updates.ts`; the scheduler job `updates`). The request is a plain GET carrying nothing
  about the install. Admin (owner and admin, self-hosted only) shows "On Deck 1.3.0 is available" with the release notes,
  the `docker pull` and Compose commands to copy, and a "Stop checking" switch; a release whose notes contain
  `[image-only]` says it must be installed by pulling the image. A development build (`ONDECK_VERSION` not a version)
  doesn't compare. `ONDECK_RELEASES_URL` points the check somewhere else (used to test it). It only tells: nothing installs
  itself. Not built from the "At 1.0" plan: the signed in-app "Update now" bundle.
- **Still to do:** building and running the Docker image on the NAS (Intel/AMD, not just this Mac's ARM).


## Signed "Update now" (built, not yet released)

Admin → Services shows **Update now** when a newer release carries a signed bundle and the install can take it. Everything below was exercised in a throwaway container with a test key and a local release feed; **a real GitHub release and the real signing secret have not been tried.**

- **Trust.** A bundle (container/, supabase/functions, types.ts, built web) is gzip-of-JSON, with a manifest `{version, minImage, deno, sha256, size, built}` signed with Ed25519. The public key is `container/update-key.pub` in the image (read-only to the server). The launcher re-verifies signature, size and hash on **every start**, so a file planted in `/data` is never run.
- **Launcher** (`container/launcher.ts`, the image CMD, never itself updated): starts the server from the image or the active bundle, restarts on exit 75, forwards SIGTERM. After an update the new server must answer `/healthz` with its version within 90 s, else the launcher goes back and restores `pre-<version>.sqlite`. Three quick crashes drop the bundle for the image's code. A newer image always beats an older bundle; a `dev` image never uses bundles.
- **Image-only** releases (`[image-only]` in the notes, a major bump, a different Deno, or a `minImage` above the image) show the pull command instead.
- **Roll back** returns to the previous version without restoring the database; if the old code can't use the newer database it stays on the new one and says so.
- **Hosted** never loads any of this (`updates.apply/rollback` refuse without `FUNCTIONS_BASE_URL`).

### To switch it on (owner, once)

1. `deno run --allow-read --allow-write scripts/make-update-key.ts` (writes the private key to a 0600 file and the public key to `container/update-key.pub`).
2. Commit the public key. `gh secret set UPDATE_SIGNING_KEY < ondeck-update-signing.key`, keep a copy in a password manager, delete the file.
3. Tag a release; the workflow signs and attaches `ondeck-<v>.{bundle.gz,manifest.json,manifest.sig}`. Without the secret the release still goes out with only the pull command.

Losing the key means a new pair and one new image for everyone. No SMTP/email: invites and resets are copy-a-link and `ondeck reset`.
