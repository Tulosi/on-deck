# Standard-user onboarding (draft)

Status: draft for review, nothing built. The admin side is in [ONBOARDING-ADMIN.md](ONBOARDING-ADMIN.md); this is
what everyone sees once they have an account, the admin included (for their own library).

## What exists today

- **Signing up:** email and password on the sign-in page, then straight into an empty Home that says "What do you
  want to get to? Your library is empty. Use the search bar above…". Nothing else guides a new person.
- **Personal settings already in Settings:** Connections (Plex, Jellyfin, Emby, Seerr, Steam, GOG), Bring your
  history (Letterboxd, IMDb and Goodreads files), Region, Streaming services, Notifications (push per device),
  Default collections (Waitlist, Early Access, Deals), Phone tabs, Sharing, Backup and restore, theme.
- **Imports:** Plex, Jellyfin, Steam and GOG imports (`/import/:source`) and file imports (`/import-file/:service`)
  each have their own page where you check everything before it's added.
- **Signed out:** the sample library, which is its own thing and stays as it is.

Most of what onboarding needs is built. Onboarding is mainly an order and a voice for things that exist, plus a
way back into the guide after each import.

## Principles

- **Short.** About 3 minutes if you skip the imports. Each step is one screen with one question.
- **Everything is skippable and changeable later** in Settings. The only required thing is the account.
- **Ask only what changes something.** Each step says what its answer does ("Shows where each title is streaming
  in Canada").
- **Ends with something in the library** whenever possible, so the first Home isn't empty.
- **Only shows what this install can do.** If the admin hasn't set up book search, the Books choice says "Not set
  up on this server yet" and the Goodreads import isn't offered.

## How people arrive

1. **From an invite link** (the usual way): the link opens **Create your account** with the email filled in (from the
   invite, if the admin gave one), the inviter's name ("Sam invited you to On Deck") and their note, if any. Name,
   email, password.
2. **Open sign-up**: the same screen, from **Create an account** on the sign-in page.
3. **Added by an admin** with a temporary password: first sign-in asks for a new password, then the guide.
4. **The admin**: the admin setup guide's last screen hands over: "Now set up your own library".

Then the guide starts. It's full-page, like the admin guide: steps on the left (a step count on phones), one step
on the right, **Back**, **Skip** and **Continue** at the bottom (pinned to the bottom on phones).

## The steps

### 1. What do you track?

Four large tiles, pick any: **Movies, TV shows, Games, Books**. All four start selected. The line under the
heading: "Pick any. This only decides what the next steps ask about; everything stays in On Deck."

- Only shapes the guide: it decides which later steps and sources appear (no games, no Steam/GOG; no movies or TV,
  no streaming services or media servers; the popular picks in step 4 follow it too). Library, the nav and the
  phone tabs keep showing every type.

### 2. Where you watch (movies or TV only)

- **Region**: filled in from the browser's language and time zone ("Canada?"), changeable.
- **Streaming services**: logos of that region's common services, tap the ones you pay for. Search for the rest.
- What it does: "Where to watch shows these first, and Home can tell you when something you want lands on one."

### 3. Bring your library

The biggest step, and the most optional. One screen with the sources that match step 1, each a row with what it
brings and how long it takes:

| Source | Brings | Shown when |
|---|---|---|
| Plex | Watch history, then keeps progress in sync | Movies or TV |
| Jellyfin / Emby | Watch history, then keeps progress in sync | Movies or TV |
| Letterboxd (file) | Films watched, dates, ratings | Movies |
| IMDb (file) | Ratings and watchlist | Movies or TV |
| Steam | Library and wishlist; marks what you own | Games |
| GOG | Library | Games |
| Goodreads (file) | Books read, dates, ratings, to-read shelf | Books, if book search is set up |

- **Connect** / **Import** opens the existing page for that source, with a way back: after an import (or Cancel),
  you return here with a tick and a count on that row ("Plex · 312 titles added").
- Rows for things already connected show as done.
- Several can be done in a row; **Continue** moves on whenever you like.
- Seerr is left to Settings: it's about requesting, not about your library.

### 4. Add a few things (if the library is still empty)

Shown only when nothing came in at step 3. A search box and a short grid of what's popular this week for the
types picked in step 1 (posters, from TMDB and IGDB). Tap a poster to add it to **Want to watch / play / read**;
tap again for the other statuses. "Add 3 or so to get started" with a live count; **Continue** works at zero.

### 5. Stay in the loop

- What On Deck can tell you about: a new episode of something you watch, a release date for something you want,
  a price drop on a game on your list.
- **Turn on notifications on this device** (asks the browser). On iPhone and iPad: notifications only work once On
  Deck is on the Home Screen, so this step first shows how to add it (Share → Add to Home Screen, with a picture),
  then the switch.
- Mentions that other devices are turned on from each device's Settings.

### Done

- What's set up, in a sentence or two ("312 titles from Plex, 4 streaming services, notifications on this phone").
- Three short pointers, no tour: **Up next** on Home is what to watch, play or read next; **/** searches from
  anywhere; **Settings** changes any of this.
- **Go to Home**.

## Leaving and coming back

- The guide can be closed at any step (**Finish later**). Where you got to is saved on the account
  (`profiles.onboarding`: step reached, steps skipped, finished at), so it resumes on any device.
- Until it's finished or dismissed, Home shows a small **Finish setting up** card (steps left, **Continue**,
  **Dismiss**), sized and capped like other notices.
- Settings gets **Run the setup guide again**, for anyone who skipped too much.
- **Existing accounts** (anything in the library already) never see the guide unprompted; the Settings link is
  there if they want it.

## Empty states that still matter

People who skip everything land on an empty Home. It becomes a real starting point instead of one line:
- "What do you want to get to?" stays, with **Search** (focuses the search box), **Bring your library** (opens step 3
  on its own) and a row of popular titles to add with one tap.

## What the guide doesn't do

- No coach marks or tooltips pointing at the interface. The pointers on the Done screen and the empty-state actions
  cover it; tours get skipped.
- No sharing, backup, phone tab order or default collections: sensible defaults, found in Settings.
- No admin tasks: a member never sees keys or People.

## Decided

- Step 1 only shapes the guide; it doesn't hide types anywhere else (Dec 8, 2026).
- Step 4 shows the popular grid (Dec 8, 2026). Sources: TMDB's weekly trending lists for movies and TV (built-in
  key); IGDB's popularity data for games (the admin's Twitch key; check how fresh and reliable it is first); books
  only if Hardcover's API offers trending, otherwise search only for books. Cached on the server once a day; a
  type whose service isn't set up is left out of the grid.
- Invites show who sent them and an optional note (Dec 8, 2026): "Sam invited you to On Deck", then the note in
  quotes if there is one ("Our shared server for shows. Add what you're watching!"), up to 200 characters, written
  when the invite is made in Admin → People.
