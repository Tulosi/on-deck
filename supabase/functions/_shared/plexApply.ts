// What a Plex watch-history read means for one library item. Plain TypeScript, shared by the show page,
// the app's background sync and the `daily` job, so all three apply exactly the same rules.
//  - TV: Watched-up-to mirrors Plex exactly (forwards or backwards), and so do single episodes: every episode
//    the server has is ticked as watched there (an unwatched one before the last watched is a gap, not
//    watched), except ones you've set by hand against it ("!s:e" holds that value: e.g. earlier seasons watched
//    on another service). A hand-set episode goes back to following the server once the server agrees.
//    Episodes the server doesn't have keep whatever you ticked. Progress: Wanted → In Progress once
//    anything is watched; Watched once the final episode of an ended / cancelled show is watched.
//  - Movies (forward only): started → In Progress (from Wanted); finished → Watched (from Wanted / In Progress).
//  - Never touches Dropped titles, or anything with Plex sync switched off for it.

export type Progress = 'wanted' | 'in_progress' | 'caught_up' | 'stalled' | 'completed' | 'dropped'

export interface PlexWatchResult {
  configured?: boolean
  found?: boolean
  lastWatched?: { season: number; episode: number } | null
  /** TV: how many episodes the server listed (0 = the list came back empty). */
  plexEpisodes?: number
  /** TV: episode numbers on the server per season, and the ones watched there (older function versions: absent). */
  have?: Record<string, number[]>
  seen?: Record<string, number[]>
  movie?: { state: 'watched' | 'in_progress' | 'unwatched'; percent: number }
}

export interface PlexItemState {
  mediaType: 'movie' | 'tv'
  progress: Progress
  tvProgress: { season: number; episode: number } | null
  plexSync: boolean
  /** TV: TMDB status ("Ended", "Canceled", "Returning Series" …). */
  showStatus?: string | null
  /** TV: the last real season and its episode count. */
  finalSeason?: { season_number: number; episode_count: number } | null
  /** TV: per-season settings ("watched" / "unwatched" / "ignored"; missing = follows the pointer). */
  seasonOverrides?: Record<string, string> | null
  /** TV: single episodes ticked ("<season>:<episode>" → watched or not). */
  episodeOverrides?: Record<string, boolean> | null
}

export interface PlexPatch {
  /** TV only; null = nothing watched on Plex. */
  tvProgress?: { season: number; episode: number } | null
  progress?: Progress
  /** TV: the ticks, all of them (not just the changed ones). */
  episodeOverrides?: Record<string, boolean>
}

type Ep = { season: number; episode: number }

/**
 * The ticks that make every episode on the server read as it does there, on top of `pointer` and the season
 * settings. Ticks for episodes the server doesn't have are kept. Undefined when the server didn't say.
 */
export function syncedTicks(item: PlexItemState, pointer: Ep | null, w: PlexWatchResult): Record<string, boolean> | undefined {
  if (!w.have || !w.seen) return undefined
  const ticks: Record<string, boolean> = { ...(item.episodeOverrides ?? {}) }
  for (const [season, eps] of Object.entries(w.have)) {
    const s = Number(season)
    const o = item.seasonOverrides?.[season]
    if (o === 'ignored') continue
    const seen = new Set(w.seen[season] ?? [])
    for (const e of eps) {
      const key = `${s}:${e}`
      // Set by hand against the server ("!s:e" holds the value): kept until the server agrees, then let go.
      const held = ticks[`!${key}`]
      if (held !== undefined) {
        if (seen.has(e) !== held) {
          ticks[key] = held
          continue
        }
        delete ticks[`!${key}`]
      }
      delete ticks[key]
      const base =
        o === 'watched'
          ? true
          : o === 'unwatched'
            ? false
            : !!pointer && (s < pointer.season || (s === pointer.season && e <= pointer.episode))
      if (seen.has(e) !== base) ticks[key] = seen.has(e)
    }
  }
  return ticks
}

const sameTicks = (a: Record<string, boolean>, b: Record<string, boolean>) =>
  Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([k, v]) => b[k] === v)

/** The change to make, or null when nothing should change. */
export function plexPatch(item: PlexItemState, w: PlexWatchResult | null | undefined): PlexPatch | null {
  if (!w || !w.configured || !w.found || !item.plexSync) return null

  if (item.mediaType === 'movie') {
    if (!w.movie) return null
    if (w.movie.state === 'watched' && (item.progress === 'wanted' || item.progress === 'in_progress')) return { progress: 'completed' }
    if (w.movie.state === 'in_progress' && item.progress === 'wanted') return { progress: 'in_progress' }
    return null
  }

  const target = w.lastWatched ?? null
  const cur = item.tvProgress
  // A read with no episodes at all (a server that's still starting up, a half-answered request) says nothing about
  // what you've watched: keep what's saved. A real "nothing watched" still lists the episodes, just all unwatched.
  if (!target && cur && (w.plexEpisodes === 0 || (!!w.have && Object.keys(w.have).length === 0))) return null
  const same = (!target && !cur) || (!!target && !!cur && target.season === cur.season && target.episode === cur.episode)
  const ticks = syncedTicks(item, target, w)
  const newTicks = !!ticks && !sameTicks(ticks, item.episodeOverrides ?? {})
  if (same && !newTicks) return null
  const patch: PlexPatch = newTicks ? { episodeOverrides: ticks } : {}
  if (same) return patch
  patch.tvProgress = target ? { season: target.season, episode: target.episode } : null
  if (target && item.progress !== 'dropped') {
    const f = item.finalSeason
    const ended = item.showStatus === 'Ended' || item.showStatus === 'Canceled'
    if (ended && f && target.season === f.season_number && target.episode >= f.episode_count) patch.progress = 'completed'
    else if (item.progress === 'wanted') patch.progress = 'in_progress'
  }
  return patch
}

/** The last real season (specials excluded) from TMDB's stored seasons. */
export function finalSeasonOf(details: Record<string, unknown> | null | undefined): PlexItemState['finalSeason'] {
  const seasons = Array.isArray(details?.seasons)
    ? (details!.seasons as { season_number: number; episode_count: number }[]).filter((s) => s.season_number > 0 && s.episode_count > 0)
    : []
  return seasons.length ? seasons[seasons.length - 1] : null
}

// ─── Plex and Jellyfin ─────────────────────────────────────────────────────
// Jellyfin's sync result has the same shape, so plexPatch applies either. When a title is on both servers, one
// tracks it: the user's choice for that title (user_items.watch_source), else Plex, else Jellyfin.

export type WatchSource = 'plex' | 'jellyfin'

const found = (w: PlexWatchResult | null | undefined) => !!(w && w.configured && w.found)

/** Which server's history tracks this title, or null when neither has it. */
export function pickSource(
  chosen: WatchSource | null | undefined,
  plex: PlexWatchResult | null | undefined,
  jellyfin: PlexWatchResult | null | undefined,
): WatchSource | null {
  const has = { plex: found(plex), jellyfin: found(jellyfin) }
  if (chosen && has[chosen]) return chosen
  if (has.plex) return 'plex'
  if (has.jellyfin) return 'jellyfin'
  return null
}

export const sourceName = (s: WatchSource) => (s === 'plex' ? 'Plex' : 'Jellyfin')
