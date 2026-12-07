// Shared domain types. These mirror the Supabase schema in supabase/migrations.

export type MediaType = 'movie' | 'tv' | 'game' | 'book'
export type Progress = 'wanted' | 'in_progress' | 'caught_up' | 'stalled' | 'completed' | 'dropped'
export type Verdict = 'liked' | 'disliked'
export type Priority = 'high' | 'medium' | 'low'
export type PlexStatus = 'available' | 'requested' | 'missing'
export type SeasonOverride = 'watched' | 'unwatched' | 'ignored'

/** Shared, cached metadata for a title (one row per real-world title). */
export interface Title {
  id: string
  mediaType: MediaType
  title: string
  year?: number
  coverUrl?: string
  genres: string[]
  /** Headline score for the poster card: IMDb (film/TV), Steam % (games), Hardcover (books). */
  score?: { label: string; value: string }
  /** Small line under the year, e.g. author or developer. */
  byline?: string
  backdropUrl?: string
  overview?: string
  releaseDate?: string
  /** `${mediaType}:${source}:${sourceId}` — matches search results to titles already on deck. */
  sourceKey?: string
  /** Type-specific extras from the source (runtime, seasons, networks …). */
  details?: Record<string, unknown>
  /** Games on Steam: the store app id (for Open in Steam). */
  steamAppId?: number
  /** Games on GOG: the product id (for Open in GOG Galaxy). */
  gogId?: number
  /** Movies / TV: IMDb id ("tt0133093"), for links to IMDb. */
  imdbId?: string
  /** All known review scores (the poster shows only `score`). */
  ratings?: {
    imdb?: string
    rottenTomatoes?: string
    rtAudience?: string
    /** Games only. */
    metacritic?: string
    tmdb?: number
  }
  /** Movie/TV whose review scores are missing or stale — the app refreshes them in the background. */
  needsScores?: boolean
}

/** A user's tracking state for one title. */
export interface UserItem {
  id: string
  title: Title
  owned: boolean
  progress: Progress
  verdict?: Verdict
  favourite: boolean
  priority?: Priority
  notes?: string
  tvProgress?: { season: number; episode: number }
  /** TV: Watched-up-to mirrors Plex (default) unless the user overrode it for this show. */
  plexSync?: boolean
  /** On both Plex and Jellyfin: which server's watch history tracks it. Unset = Plex first, then Jellyfin. */
  watchSource?: 'plex' | 'jellyfin'
  /** Games on both Steam and GOG: which platform's play time and launch link it uses. Unset = Steam first, then GOG. */
  gameSource?: 'steam' | 'gog'
  /** More than one of your Plex servers has it: which one tracks it (Plex machine id). Unset = your own servers first. */
  plexServer?: string
  /** "Notify me": release, availability and price alerts for this title (default on). */
  notify?: boolean
  /** Home rating prompts dismissed with "Dismiss" ("title", "s2" …). */
  ratingSkipped?: string[]
  /** Games / books: when it was set to Stalled. */
  stalledAt?: string
  /** Set = archived (hidden by default everywhere). */
  archivedAt?: string
  /** When the user (or sync) marked it Watched/Played/Read. */
  completedAt?: string
  /** Earlier finish dates, oldest first (set by Start again: rewatch / replay / reread). */
  pastCompletions?: string[]
  /** Books: page tracking (switched on per book). `page` 0…pages; `unit` is how it's shown and typed. */
  reading?: Reading
  /** When it moved from Want to In progress. */
  startedAt?: string
  /** Games: playtime and last played, from the linked Steam account (set = in the Steam library, 0 included). */
  steamPlaytimeMinutes?: number
  steamLastPlayed?: string
  /** Games: the same from the linked GOG profile (play time counts only games started through GOG Galaxy). */
  gogPlaytimeMinutes?: number
  gogLastPlayed?: string
  /** When it was added to the deck / last changed (ISO). */
  addedAt?: string
  updatedAt?: string
  /** Last real interaction (status / episode change, Plex watch, Steam play): Home's Continue order. */
  lastActivityAt?: string
  /** Kept out of Home's "Pick it back up?" row until then (ISO), on every device. */
  snoozedUntil?: string
  /** TV: per-season completion overrides (season number → state); omitted seasons are auto. */
  seasonOverrides?: Record<string, SeasonOverride>
  /** TV: single episodes marked by hand ("<season>:<episode>" → watched or not); they win over the season and pointer. */
  episodeOverrides?: Record<string, boolean>
  /** Games only — poster badge: the cheapest current price (formatted) and its % off Steam's full price. */
  price?: { amount: string; discountPct?: number; atLow?: boolean }
  /** Games only — full price data for the user's region (official Steam-key vs key shop). */
  gamePrice?: GamePrice
  /** Movies/TV only — from the user's Seerr instance. */
  plex?: PlexStatus
  /** Movies/TV only — on the user's Jellyfin, or requested on its Seerr (undefined = not linked / not checked yet). */
  jellyfin?: PlexStatus
  /** Where it opens on the user's Plex / Jellyfin (or Emby), saved by the availability check. */
  plexLink?: string
  jellyfinLink?: string
  /** Movies/TV: on Plex or one of the user's streaming services (stored; undefined = not checked yet). */
  available?: boolean
  /** Movies/TV: where — "Plex", "Jellyfin" and/or service names. */
  availableVia?: string[]
  /** When it last became available (for Home's "Now available"). */
  becameAvailableAt?: string
}

export interface Reading {
  on: boolean
  page: number
  unit: 'pages' | 'percent'
  /** When the page was last changed (ISO). */
  at?: string
}

/** One thing that happened to a title (history_entries): the History card and the Logbook. */
export interface HistoryEntry {
  id: string
  itemId: string
  kind: 'started' | 'finished' | 'stalled' | 'dropped' | 'caught_up'
  at: string
  verdict?: Verdict
  favourite: boolean
  /** When the rating was given in Your take (absent: given before this was recorded, or imported). */
  ratedAt?: string
  note?: string
  detail: { season?: number; page?: number }
  source: 'app' | 'manual' | 'import'
}

export const mediaLabels: Record<MediaType, { singular: string; plural: string; done: string }> = {
  movie: { singular: 'Movie', plural: 'Movies', done: 'Watched' },
  tv: { singular: 'TV show', plural: 'TV shows', done: 'Watched' },
  game: { singular: 'Game', plural: 'Games', done: 'Played' },
  book: { singular: 'Book', plural: 'Books', done: 'Read' },
}

/** A game's prices in one region (from `game_prices`). */
import type { GamePrice } from '../../supabase/functions/_shared/prices.ts'
export type { GamePrice }
