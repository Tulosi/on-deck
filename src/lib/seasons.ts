// TV season helpers shared by the show page (StatusControls) and Home ("Finished recently").
import type { SeasonOverride, UserItem } from '../types'
import { todayIso } from './release'

export interface SeasonMeta {
  season_number: number
  episode_count: number
  name?: string
  air_date?: string | null
}

type Ep = { season_number?: number; episode_number?: number; air_date?: string | null }

/** The airing season's per-episode air dates (stored by the tmdb function since airing_v 1), if any. */
export function airingDates(item: UserItem): { season_number: number; air_dates: (string | null)[] } | null {
  const a = item.title.details?.airing_season as { season_number?: number; air_dates?: unknown } | null | undefined
  if (!a || typeof a.season_number !== 'number' || !Array.isArray(a.air_dates) || a.air_dates.length === 0) return null
  return { season_number: a.season_number, air_dates: a.air_dates as (string | null)[] }
}

/** The stored air date of one episode of the airing season, if known. */
export function episodeAirDate(item: UserItem, ep: { season: number; episode: number }): string | null {
  const a = airingDates(item)
  return a && a.season_number === ep.season ? (a.air_dates[ep.episode - 1] ?? null) : null
}

/**
 * The first episode we can't yet show has aired, as { season, episode }, or null when everything listed has.
 * TMDB's "next episode" is the starting point, but it lags: on a premiere day it still names the episode airing
 * today (and a two-episode premiere leaves the second one unaccounted for). So an episode also counts as aired
 * when its air date has come (local date), when TMDB's last aired episode is at or past it, or when you've
 * watched it (Plex syncing S1E2 proves S1E2 is out).
 */
export function firstUnaired(item: UserItem): { season: number; episode: number } | null {
  const d = item.title.details ?? {}
  const next = d.next_episode_to_air as Ep | null | undefined
  // Best evidence: the airing season's own episode dates (a whole season dropped today counts in full).
  const dates = airingDates(item)
  if (dates) {
    const today = todayIso()
    const i = dates.air_dates.findIndex((a) => !a || a > today)
    if (i < 0) {
      // The whole airing season is out. What's after it hasn't started, unless TMDB's last aired episode or your own
      // progress says a later season has (the stored dates can be an older season's until the next refresh).
      const after =
        next?.season_number != null && next.season_number > dates.season_number
          ? { season: next.season_number, episode: next.episode_number ?? 1 }
          : { season: dates.season_number + 1, episode: 1 }
      const last = d.last_episode_to_air as Ep | null | undefined
      for (const at of [
        last?.season_number != null && last.episode_number != null ? { season: last.season_number, episode: last.episode_number } : null,
        item.tvProgress,
      ]) {
        if (at && (at.season > after.season || (at.season === after.season && at.episode >= after.episode))) {
          after.season = at.season
          after.episode = at.episode + 1
        }
      }
      return after
    }
    const at = item.tvProgress
    // Your progress still wins if it's ahead of the dates (proof it's out).
    if (at && (at.season > dates.season_number || (at.season === dates.season_number && at.episode > i)))
      return { season: at.season, episode: at.episode + 1 }
    return { season: dates.season_number, episode: i + 1 }
  }
  if (next?.season_number == null) return null
  let season = next.season_number
  let episode = next.episode_number ?? 1
  const passIf = (at: { season: number; episode: number } | null | undefined) => {
    if (at && (at.season > season || (at.season === season && at.episode >= episode))) {
      season = at.season
      episode = at.episode + 1
    }
  }
  if (next.air_date && next.air_date <= todayIso()) passIf({ season, episode })
  const last = d.last_episode_to_air as Ep | null | undefined
  if (last?.season_number != null && last.episode_number != null) passIf({ season: last.season_number, episode: last.episode_number })
  passIf(item.tvProgress)
  return { season, episode }
}

/** True when what TMDB calls the next episode has already aired by the evidence above (its data is a day behind). */
export function nextIsStale(item: UserItem): boolean {
  if (airingDates(item)) return false
  const next = item.title.details?.next_episode_to_air as Ep | null | undefined
  const f = firstUnaired(item)
  return !!next?.season_number && !!f && (f.season !== next.season_number || f.episode !== (next.episode_number ?? 1))
}

/**
 * Episodes aired so far in a season. Finished seasons count in full; the current season counts up to the first
 * episode not known to have aired (see firstUnaired); seasons that haven't started don't count.
 */
export function airedCounter(item: UserItem) {
  const first = firstUnaired(item)
  const today = todayIso()
  const at = item.tvProgress
  return (s: SeasonMeta) => {
    // Never fewer than you've watched: that's proof they're out.
    const seen = at && at.season === s.season_number ? at.episode : at && at.season > s.season_number ? s.episode_count : 0
    if (first) {
      if (s.season_number === first.season) return Math.max(seen, first.episode - 1)
      if (s.season_number > first.season) return seen
    }
    if (s.air_date && s.air_date > today) return seen
    return Math.max(seen, s.episode_count)
  }
}

export const overrideOf = (item: UserItem, season: number): SeasonOverride | 'auto' => item.seasonOverrides?.[String(season)] ?? 'auto'

/** Watched by the season setting and the "watched up to" pointer alone, before single-episode ticks. */
function baseWatched(item: UserItem, season: number, episode: number): boolean {
  const o = overrideOf(item, season)
  if (o === 'watched') return true
  if (o === 'unwatched' || o === 'ignored') return false
  const at = item.tvProgress
  return !!at && (season < at.season || (season === at.season && episode <= at.episode))
}

export const episodeKey = (season: number, episode: number) => `${season}:${episode}`

/** One episode watched? A tick by hand wins over the season setting and the pointer; ignored seasons never count. */
export function episodeWatched(item: UserItem, season: number, episode: number): boolean {
  if (overrideOf(item, season) === 'ignored') return false
  return item.episodeOverrides?.[episodeKey(season, episode)] ?? baseWatched(item, season, episode)
}

/** Watched episodes in one season: single-episode ticks, then the season setting, then the Progress pointer. */
export function watchedIn(item: UserItem, s: SeasonMeta, aired: number): number {
  const o = overrideOf(item, s.season_number)
  if (o === 'ignored') return 0
  const at = item.tvProgress
  let n =
    o === 'watched'
      ? aired
      : o === 'unwatched' || !at
        ? 0
        : s.season_number < at.season
          ? aired
          : s.season_number === at.season
            ? Math.min(at.episode, aired)
            : 0
  for (const [key, v] of Object.entries(item.episodeOverrides ?? {})) {
    const [season, ep] = key.split(':').map(Number)
    if (season !== s.season_number || ep < 1 || ep > aired) continue
    const base = baseWatched(item, season, ep)
    if (v && !base) n++
    else if (!v && base) n--
  }
  return n
}

/**
 * The save that marks one episode watched, keeping the rest as they are. The usual case (the next episode after
 * "watched up to") moves the pointer and drops ticks it now covers; an episode the pointer or its season already
 * counts just loses its "not watched" tick; anything else gets a tick of its own.
 */
export function watchEpisodePatch(
  item: UserItem,
  ep: { season: number; episode: number },
): { tvProgress?: { season: number; episode: number }; episodeOverrides?: Record<string, boolean> } {
  const key = episodeKey(ep.season, ep.episode)
  const ticks = { ...(item.episodeOverrides ?? {}) }
  if (baseWatched(item, ep.season, ep.episode)) {
    if (!(key in ticks)) return {}
    delete ticks[key]
    delete ticks[holdKey(ep.season, ep.episode)]
    return { episodeOverrides: ticks }
  }
  const at = item.tvProgress
  const ahead = !at || ep.season > at.season || (ep.season === at.season && ep.episode > at.episode)
  if (ahead && overrideOf(item, ep.season) === 'auto') {
    // Moving the pointer counts everything before it: ticks there that said "watched" now say nothing new.
    for (const [k, v] of Object.entries(ticks)) {
      const [s, e] = k.split(':').map(Number)
      if (v && (s < ep.season || (s === ep.season && e <= ep.episode))) delete ticks[k]
    }
    delete ticks[key]
    return Object.keys(ticks).length === Object.keys(item.episodeOverrides ?? {}).length
      ? { tvProgress: ep }
      : { tvProgress: ep, episodeOverrides: ticks }
  }
  ticks[key] = true
  return { episodeOverrides: ticks }
}

/**
 * An episode set by hand against what the synced server says (watched elsewhere, or unwatched here though watched
 * there): "!<season>:<episode>" holds the value, and sync leaves it until the server agrees (plexApply.ts).
 */
export const holdKey = (season: number, episode: number) => `!${episodeKey(season, episode)}`

/**
 * The save that sets one episode to watched or not, as a tick by hand (dropped when it matches the rest).
 * `hold`: a value sync should keep (see holdKey).
 */
export function tickEpisodePatch(
  item: UserItem,
  season: number,
  episode: number,
  watched: boolean,
  hold = false,
): { episodeOverrides: Record<string, boolean> } {
  const ticks = { ...(item.episodeOverrides ?? {}) }
  delete ticks[holdKey(season, episode)]
  if (hold) {
    ticks[episodeKey(season, episode)] = watched
    ticks[holdKey(season, episode)] = watched
  } else if (baseWatched(item, season, episode) === watched) delete ticks[episodeKey(season, episode)]
  else ticks[episodeKey(season, episode)] = watched
  return { episodeOverrides: ticks }
}

/**
 * Real seasons (specials excluded) with their episode counts, from the title's TMDB details.
 * The stored counts can lag behind an airing season, so the next announced episode, or your own progress, raises it.
 */
export function seasonsOf(item: UserItem): SeasonMeta[] {
  const raw = item.title.details?.seasons
  if (!Array.isArray(raw)) return []
  const next = item.title.details?.next_episode_to_air as { season_number?: number; episode_number?: number } | null
  const at = item.tvProgress
  const dates = airingDates(item)
  // Raise a lagging count to the airing season's episode list, the next announced episode, or what you've watched.
  const atLeast = (s: SeasonMeta) =>
    Math.max(
      s.episode_count,
      dates?.season_number === s.season_number ? dates.air_dates.length : 0,
      next?.season_number === s.season_number ? (next.episode_number ?? 0) : 0,
      at?.season === s.season_number ? at.episode : 0,
    )
  return (raw as SeasonMeta[])
    .filter((s) => s.season_number > 0)
    .map((s) => (atLeast(s) > s.episode_count ? { ...s, episode_count: atLeast(s) } : s))
    .filter((s) => s.episode_count > 0)
}

/** Seasons you've fully watched (aired episodes all watched, not ignored), oldest first. */
export function finishedSeasons(item: UserItem): number[] {
  const seasons = seasonsOf(item)
  const airedIn = airedCounter(item)
  return seasons
    .filter((s) => {
      const n = airedIn(s)
      if (n === 0 || n < s.episode_count) return false // not fully aired yet
      if (overrideOf(item, s.season_number) === 'ignored') return false
      return watchedIn(item, s, n) >= n
    })
    .map((s) => s.season_number)
}

/**
 * Watched / ignored / aired episodes across the show. Ignored seasons stay in the total and count as
 * done, but are reported separately so the bar can show them in their own colour.
 */
export function completion(item: UserItem, seasons: SeasonMeta[]): { watched: number; ignored: number; aired: number } {
  const airedIn = airedCounter(item)
  let watched = 0
  let ignored = 0
  let aired = 0
  for (const s of seasons) {
    const n = airedIn(s)
    aired += n
    if (overrideOf(item, s.season_number) === 'ignored') ignored += n
    else watched += watchedIn(item, s, n)
  }
  return { watched, ignored, aired }
}

/** TMDB statuses for shows that will get more episodes. */
const ONGOING = new Set(['Returning Series', 'In Production', 'Planned', 'Pilot'])

/** Will this show get more episodes? (Ongoing status, or a next episode is announced.) */
export function isOngoing(item: UserItem): boolean {
  const d = item.title.details ?? {}
  return ONGOING.has(String(d.status ?? '')) || !!(d.next_episode_to_air as { air_date?: string } | null)?.air_date
}

/** Every episode aired so far is watched (or in an ignored season). False when nothing has aired. */
export function allAiredWatched(item: UserItem): boolean {
  if (item.title.mediaType !== 'tv') return false
  const seasons = seasonsOf(item)
  if (seasons.length === 0) return false
  const c = completion(item, seasons)
  return c.aired > 0 && c.watched + c.ignored >= c.aired
}
