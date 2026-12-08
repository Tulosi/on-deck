# User onboarding build plan

How to build [ONBOARDING-USER.md](ONBOARDING-USER.md) on today's hosted site, in stages that each ship on their own.
Written Dec 8, 2026. Database migrations and Edge Function deploys wait for a yes, as usual.

## What exists to build on

- **Joining:** `/join/:token`, open sign-up through the `join` function, and **Choose a new password** for accounts an
  admin added (Admin stage 4).
- **Settings pieces to reuse as they are:** Region and Streaming services (Settings.tsx), push notifications
  (`PushControls`, which already explains Add to Home Screen on iPhone and iPad), the import pages
  (`/import/:source`, `/import-file/:service`) and Connections.
- **The admin setup guide** (`/admin/setup`): the full-page layout, steps rail and phone step count to copy.

## Stage 1: The guide and its short steps

**Database** (one migration): `profiles.onboarding jsonb` (null until the guide starts):
`{ types, step, skipped, finishedAt, dismissedAt }`. Read on its own, so the app keeps working before the migration.

**App:**
- `/welcome`: full page like the admin guide. Steps: **What do you track?** → **Where you watch** (movies or TV
  only: Region and Streaming services) → **Stay in the loop** (push on this device) → **Done**. Bring your library
  and Add a few things slot in with stages 2 and 3.
- **Who sees it:** a new account opens on `/welcome` once (after joining, after choosing a new password, or on first
  sign-in) when its library is empty and `onboarding` is null. Existing accounts never see it unprompted.
- Progress saved on the account after each step, so it resumes on any device. **Finish later** leaves it.
- Home: a **Finish setting up** card while it's started but not finished or dismissed (Continue, Dismiss).
- Settings: **Run the setup guide again**.

**Done when:** a new invited account lands in the guide, can leave and resume on another device, and an existing
account never sees it.

## Stage 2: Bring your library

- The step lists the sources that match step 1 (Plex, Jellyfin/Emby, Letterboxd, IMDb, Steam, GOG, Goodreads), each
  with what it brings. **Connect** / **Import** opens the existing page with `?from=welcome`; finishing or cancelling
  there comes back to the guide, with a tick and a count on that row.
- Rows already connected show as done. Goodreads only when book search is set up.
- **Built:** the step reuses Settings' connection cards, so Plex, Jellyfin, Emby, Steam and GOG are connected right
  in the guide (Steam's sign-in comes back to `/welcome`). Their Import, and the file imports, open with
  `?from=welcome`: a "Back to setup" button there, and what was added is counted in `onboarding.imported`, shown as
  "Added so far" on the step and in the Done summary. The file rows don't yet hide Goodreads and StoryGraph when
  book search isn't set up (the app has no public way to know); there the import only says "Finding titles stopped
  partway".

## Stage 3: Popular picks

- Server: a `popular` action (TMDB weekly trending for movies and TV; IGDB popularity for games, after checking how
  fresh it is; books only if Hardcover offers trending), cached once a day, leaving out any type not set up.
- The guide's **Add a few things** step (only when the library is still empty): search plus a grid of posters, tap
  to add as Want to watch / play / read.
- The empty Home: **Search**, **Bring your library**, and the same popular row.
- **Built:** `popular` on the `tmdb` function (`/trending/{movie|tv}/week`) and the `igdb` function (IGDB popularity
  type 2, Want to Play, whole PC games with a cover, no erotic theme; picked over visits, playing and Steam peak
  players after comparing them live), 12 each, kept for a day in the function and in the app. Books are
  search only: Hardcover's API documents no trending query. The guide's step shows while the library is empty (and
  stays once seen); **Bring your library** on the empty Home opens `/welcome?step=library`.

## Order

| Stage | Depends on | Size | Ships |
|---|---|---|---|
| 1. Guide and short steps | — | Medium | One migration, app only |
| 2. Bring your library | 1 | Medium | App only |
| 3. Popular picks | 1 | Medium | One function change, app |
