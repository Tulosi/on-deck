<p align="center">
  <img src="public/icon.svg" alt="On Deck logo" width="96" height="96">
</p>

<h1 align="center">On Deck</h1>

<p align="center">
  <strong>The shortlist for the movies, shows, games and books you actually mean to get to.</strong><br>
  One place for what's next, kept up to date by the services you already use.
</p>

<p align="center">
  <a href="https://tulosi.github.io/on-deck/"><strong>Try the sample library</strong></a> ·
  <a href="#features">Features</a> ·
  <a href="#integrations">Integrations</a> ·
  <a href="#run-it-yourself">Run it yourself</a> ·
  <a href="docs/ROADMAP.md">Roadmap</a>
</p>

<p align="center">
  <a href="https://github.com/Tulosi/on-deck/actions/workflows/deploy.yml"><img src="https://github.com/Tulosi/on-deck/actions/workflows/deploy.yml/badge.svg" alt="Deploy status"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-4b3f2f" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/PWA-installable-4b3f2f" alt="Installable PWA">
  <img src="https://img.shields.io/badge/React-19-4b3f2f?logo=react" alt="React">
  <img src="https://img.shields.io/badge/Supabase-Postgres%20%2B%20Edge%20Functions-4b3f2f?logo=supabase" alt="Supabase">
</p>

<p align="center">
  <img src="docs/screenshots/home.jpg" alt="On Deck Home: Up next cards for a TV show, a book and a game, the next seven days, and New for you" width="900">
</p>

## Why On Deck

Watchlists and backlogs grow until they stop being useful. Each kind of media lives in a different app: a
watchlist for films, a tracker for shows, Steam's wishlist for games, a reading list somewhere else. None of
them knows what's on your Plex, what's free on your streaming services, or whether that game is finally on sale.

On Deck is not a catalogue of everything you've ever seen. It's the short list of what's **next**, across all
four kinds of media, and it fills in the parts you'd otherwise check by hand:

- **What can I start right now?** It knows what's on your Plex or Jellyfin, which of your streaming services
  carry a title, and which games you already own on Steam or GOG.
- **Where was I?** Watch progress syncs from your media server, so the next episode is always the right one.
- **What's coming?** New episodes, seasons, film releases and game launches land on one calendar, with alerts.
- **Is it worth it?** Scores from IMDb, Rotten Tomatoes, Steam and Hardcover, plus game prices against their
  historical lows.

## Features

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/library.jpg" alt="Library: a poster grid of movies, shows, games and books with scores, prices and Plex availability"></td>
    <td width="50%"><img src="docs/screenshots/title-tv.jpg" alt="Title page for a TV show: status, next episode and per-season progress"></td>
  </tr>
  <tr>
    <td><b>Library.</b> Everything in one poster grid, with filters, sorting, grouping and a progress view.</td>
    <td><b>Tracking.</b> Statuses, next episode, season-by-season progress, ratings, priority and notes.</td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/title-game.jpg" alt="Title page for a game: status, rating and priority, play modes, time to beat and prices"></td>
    <td><img src="docs/screenshots/calendar.jpg" alt="Calendar: upcoming episodes, film releases and game launches grouped by week and month"></td>
  </tr>
  <tr>
    <td><b>Games.</b> Steam price, cheaper key offers and historical lows, co-op details, time to beat.</td>
    <td><b>Calendar.</b> Every upcoming episode and release, as a list or a month, and as a feed for your own calendar app.</td>
  </tr>
</table>

### Home: what to do next
- **Up next**: the next episode, the book you're reading, the game you're playing, with one-tap "Mark watched".
- **Next 7 days**, **New for you** (just released or just available), **Ready to start**, **Pick it back up?**
  for things that stalled, and **Deals** on games you want.
- **Pick for me** chooses something when you can't decide.

### Tracking
- Movies, TV, games and books, each with statuses that fit it: want to watch / in progress / caught up,
  playing / stalled / beat it, reading, dropped, and **Archive** for anything you're done thinking about.
- TV progress down to the episode, with synopses, "Mark all", rewatches and a clear **Caught up** state for
  shows between seasons.
- Ratings (liked it, didn't like it, all-time favourite), priority, notes and **Start again** for rewatches,
  replays and rereads.
- **History** on every title: each time through, with its own dates, rating and note. Add earlier times by hand.
- Book **page tracking**, switched on per book: a slider or typed page (or percent), pages left, reading pace and
  a finish estimate.

### Finding things
- One search across TMDB, IGDB and Hardcover, with titles **already in your library first**.
- **Trailers** and **More like this** on title pages (for books: the rest of the series and more by the author),
  and a **Because you liked** row on Home.
- **Collections**, including smart ones out of the box: Waitlist, Early Access, Deals, Slow weekend, Short games.
- Read-only **share links** for your whole library, one type, or one collection.

### Staying current
- **Availability**: on your Plex or Jellyfin, requested on Seerr, or on one of *your* streaming services (rent and
  buy are never shown).
- **Notifications**: in the app and as push notifications: new episodes, releases, "now available", price drops.
- **Calendar feed** you can subscribe to from Google Calendar, Apple Calendar or Outlook.
- A daily background check keeps availability and prices fresh, and **Check now** refreshes on demand.

### Logbook
**History**: everything you've started, finished, stalled and dropped, by month, across your whole library.
**Stats**: finished, time spent, backlog in and out, activity by day, time by type, where you watch, and hits and
misses. Every chart has a table view.

### Everywhere you are
<table>
  <tr>
    <td width="33%"><img src="docs/screenshots/mobile-home.jpg" alt="Home on a phone"></td>
    <td width="33%"><img src="docs/screenshots/mobile-title.jpg" alt="A title page on a phone"></td>
    <td>
      Installable as an app on your phone or desktop (PWA), with push notifications, a bottom tab bar on phones,
      and keyboard shortcuts on desktop.<br><br>
      The library is kept on your device, so Home opens instantly, even before the network answers.<br><br>
      Light and dark themes, reduced-motion support, and a table behind every chart.
    </td>
  </tr>
</table>

## Integrations

| Service | What On Deck does with it |
|---|---|
| **Plex** | Sign in with Plex's own PIN flow (your password never touches On Deck). Shows what's on your server, syncs watch progress per episode, imports your watch history, and opens titles in Plex. |
| **Jellyfin / Emby** | Linked with Quick Connect, no password typed. Same availability, watch sync, import and "Open in Jellyfin" as Plex. Use either server or both. |
| **Seerr** (Overseerr / Jellyseerr) | Shows requested / available status and lets you request a movie or pick individual seasons, for Plex and for Jellyfin. |
| **Steam** | Imports games you've played and your wishlist, keeps owned games and play time in sync, Steam prices, review scores and Steam Deck compatibility. |
| **GOG** | Imports the games on your GOG profile and keeps ownership in sync. |
| **Letterboxd, IMDb, Goodreads, StoryGraph** | Bring your history from their export files: watched and read dates, rewatches, ratings (you choose how stars map), reviews and watchlists. The file is read in your browser; you check every match before anything is added. |
| **Streaming services** | Pick the services you pay for; title pages show only those (included or free with ads), for your region. Data from TMDB, powered by JustWatch. |
| **TMDB** | Movie and TV metadata, artwork, cast, seasons and episode air dates. |
| **IGDB** | Game metadata, artwork, release dates, play modes and time to beat. |
| **Hardcover** | Book metadata, covers, page counts and ratings. |
| **MDBList / OMDb** | IMDb and Rotten Tomatoes (critics and audience) scores. |
| **IsThereAnyDeal / gg.deals** | Cheaper Steam keys from other stores and key shops, with historical lows. |
| **Your calendar app** | A private calendar feed of everything upcoming in your library. |

Every API key and server token stays on the server. The browser only ever sees the public Supabase URL and anon
key; Row Level Security keeps each person's library to themselves.

## Run it yourself

**Just want to look around?** The [hosted app](https://tulosi.github.io/on-deck/) opens on a sample library
you can play with: mark episodes, change statuses, rate things. Nothing is saved until you sign in.

**Self-hosting** as a single container is planned for 1.0 (see the [roadmap](docs/ROADMAP.md)). Today On Deck
runs as a static site on GitHub Pages with a Supabase backend.

### Develop locally

```bash
npm install
npm run dev
```

Opens at http://localhost:5173. Without Supabase keys the app runs in **preview mode** on the sample library.
To connect Supabase, copy `.env.example` to `.env.local` and fill in the two `VITE_` values.

<details>
<summary><b>Backend (Supabase)</b></summary>

The Supabase CLI is a dev dependency, so it runs through `npx`. Run `supabase login` once in a real terminal
(it asks for a code from the browser).

```bash
npx supabase login
npx supabase link --project-ref <your-project-ref>
npx supabase db push --remote                  # apply new migrations to the hosted database
npx supabase secrets set TMDB_READ_TOKEN=…     # repeat for each server secret in .env.example
npx supabase functions deploy                  # deploy all Edge Functions
```

Where to get each API key: [docs/API-KEYS.md](docs/API-KEYS.md).

**New tables need explicit grants.** The project doesn't auto-grant table privileges to the API roles, so every
migration that creates a table must also grant access to it (see
`supabase/migrations/20261120000001_api_grants.sql`). Without that, the table returns "permission denied" even
for signed-in users.
</details>

<details>
<summary><b>Deploy</b></summary>

Push to `main` on a GitHub repo named `on-deck` with Pages set to "GitHub Actions", and add `VITE_SUPABASE_URL`
and `VITE_SUPABASE_ANON_KEY` as repository secrets. A repo with another name also needs `VITE_BASE`.
The version number is the commit count on `main`, shown in Settings.
</details>

<details>
<summary><b>Project layout</b></summary>

```
src/
  components/   App shell, navigation, poster cards, tracking controls, charts
  pages/        Home, Library, title page, Calendar, Collections, Logbook, Settings, sign-in, shared lists
  lib/          Data hooks (TanStack Query), Supabase client, offline cache, background checks, push
  data/         The sample library shown before you sign in
public/
  push-sw.js    Push notification handling inside the service worker
supabase/
  migrations/   Database schema and Row Level Security
  functions/    Edge Functions, one per outside service, plus the daily job
docs/           Product spec, roadmap, API key checklist, design and UX notes
```
</details>

### Built with
React, TypeScript and Vite · Tailwind CSS · TanStack Query · Supabase (Postgres, Auth, Edge Functions, cron) ·
Web Push · GitHub Pages.

## Documentation
- [Product spec](docs/SPEC.md): how every feature behaves
- [Roadmap](docs/ROADMAP.md): what's built and what's next
- [API keys](docs/API-KEYS.md): which services need keys and where to get them

## Credits

<a href="https://www.themoviedb.org/"><img src="https://www.themoviedb.org/assets/2/v4/logos/v2/blue_short-8e7b30f73a4020692ccca9c88bafe5dcb6f8a62a4c6bc55cd9ba82bb2cd95f6c.svg" alt="TMDB" height="12"></a>

This product uses the TMDB API but is not endorsed or certified by TMDB. Streaming availability by
[JustWatch](https://www.justwatch.com/) through TMDB. Game data from [IGDB](https://www.igdb.com/), book data
from [Hardcover](https://hardcover.app/), prices from [IsThereAnyDeal](https://isthereanydeal.com/) and
[gg.deals](https://gg.deals/). On Deck is not affiliated with Plex, Jellyfin, Emby, Seerr, Steam or GOG.

## License

[MIT](LICENSE). The data shown in the app (artwork, metadata, scores, prices) belongs to the services above and
follows their own terms.
