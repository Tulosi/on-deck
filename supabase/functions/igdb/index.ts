// Games (PC). Caller must be signed in.
//   POST { action: 'search', query }   → up to 12 PC games from IGDB (nothing stored)
//   POST { action: 'add', igdbId }     → full details, upserted into `titles`; also used to refresh a cached game
//   POST { action: 'extras', igdbId }  → trailers (YouTube ids) and similar PC games: { videos, similar } (nothing stored)
//   POST { action: 'add', steamAppId } → the same for a game only Steam knows (source 'steam'), from Steam's store
//   POST { action: 'popular' }         → the 12 PC games most wanted on IGDB, for the setup guide and the empty Home;
//                                        kept for a day
// Search also asks Steam's store, and adds the games IGDB doesn't have yet (new and Early Access releases often
// reach Steam well before IGDB).
// Sources: IGDB (details, cover, genres, modes, developer, Steam app id) · IsThereAnyDeal game info (Steam
// review %, Metacritic, Early Access, Steam user tags) · Steam store (co-op categories, free-to-play) ·
// Steam Deck compatibility report. Steam/ITAD/Deck lookups fail soft — the game is still added.
import { admin, HttpError, json, requireUser, serve } from '../_shared/http.ts'
import { igdb, igdbForStore, igdbImage, PC, type Json } from '../_shared/igdb.ts'
import { steamItem, steamRow, steamSearch } from '../_shared/steamStore.ts'
import { keyOrNull } from '../_shared/keys.ts'

const STEAM_SOURCE = 1 // IGDB external_game_source for Steam
const GOG_SOURCE = 5 // … and for GOG

/** The first 4 letters of the longest word (letters and digits only). */
const fuzzyStem = (q: string) => (q.split(/\s+/).sort((a, b) => b.length - a.length)[0] ?? q).replace(/[^A-Za-z0-9]/g, '').slice(0, 4)

const limitOf = (v: unknown) => Math.min(40, Math.max(1, Number.isInteger(v) ? (v as number) : 12))

/**
 * `fuzzy`: for near matches when a search found little. IGDB's text search needs whole words, so this looks up
 * names *containing* the start of the longest word ("hollow knigth" → "holl"), most-rated first; the app then ranks
 * them by how similar they are to what was typed.
 *
 * PC games, plus games with no platform listed yet: IGDB often adds a new or unreleased game (AetherCycle, in Early
 * Access) before anyone fills in its releases, and those would otherwise never show up.
 */
const FIELDS =
  'fields name,summary,first_release_date,cover.image_id,involved_companies.company.name,involved_companies.developer,version_parent,external_games.uid,external_games.external_game_source'
const WHERE = `(platforms = (${PC}) | platforms = null) & version_parent = null`
const igdbSearch = (q: string, limit: number) => igdb('games', `search "${q}"; ${FIELDS}; where ${WHERE}; limit ${limit};`)
const developerOf = (g: Json): string | null => ((g.involved_companies ?? []) as Json[]).find((c) => c.developer)?.company?.name ?? null
const devKey = (d: string | null | undefined) => (d ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')

/**
 * "Series: Subtitle" (or "Series - Subtitle") → ['Series', 'Subtitle']. Stores often list a spin-off under the
 * subtitle alone: "Atomic Heart: The CUBE" is "The Cube" on IGDB and "The CUBE" on Steam.
 */
function splitSubtitle(q: string): [string, string] | null {
  const m = q.match(/^(.{2,}?)\s*(?::|\s[-–—]\s)\s*(.{2,})$/)
  return m ? [m[1].trim(), m[2].trim()] : null
}

async function search(query: string, limit = 12, fuzzy = false) {
  const q = query.trim().replace(/"/g, '')
  if (q.length < 2) return json({ results: [] })
  // Steam's store in parallel (normal searches only), for games IGDB doesn't know yet.
  const steamHits = fuzzy ? Promise.resolve([]) : steamSearch(q, 8).catch(() => [])
  // "Series: Subtitle": also look up the subtitle on its own, keeping only games by the series' own developer
  // (so "Atomic Heart: The CUBE" finds Mundfish's The Cube, not every cube game).
  const parts = fuzzy ? null : splitSubtitle(q)
  const spinOffs = parts
    ? Promise.all([igdbSearch(parts[0], 6), igdbSearch(parts[1], 12), steamSearch(parts[1], 8).catch(() => [])])
        .then(([series, subs, steamSubs]) => {
          const devs = new Set(series.map((g) => devKey(developerOf(g))).filter(Boolean))
          return {
            igdb: subs.filter((g) => devs.has(devKey(developerOf(g)))),
            steam: steamSubs.filter((h) => devs.has(devKey(h.developer))),
          }
        })
        .catch(() => ({ igdb: [] as Json[], steam: [] as Awaited<ReturnType<typeof steamSearch>> }))
    : Promise.resolve({ igdb: [] as Json[], steam: [] as Awaited<ReturnType<typeof steamSearch>> })
  const direct = await igdb(
    'games',
    fuzzy
      ? `${FIELDS}; where name ~ *"${fuzzyStem(q)}"* & ${WHERE}; sort total_rating_count desc; limit ${limit};`
      : `search "${q}"; ${FIELDS}; where ${WHERE}; limit ${limit};`,
  )
  const extra = await spinOffs
  const seen = new Set(direct.map((g) => g.id))
  // Exact matches first, then the subtitle's spin-offs.
  const games = [...direct, ...extra.igdb.filter((g) => !seen.has(g.id) && seen.add(g.id))]
  const results = games.map((g) => ({
    igdbId: g.id as number,
    mediaType: 'game' as const,
    title: g.name as string,
    year: g.first_release_date ? new Date(g.first_release_date * 1000).getUTCFullYear() : null,
    posterUrl: igdbImage(g.cover?.image_id, 't_cover_small'),
    overview: (g.summary as string | undefined) ?? null,
    developer: developerOf(g),
  }))
  // Steam games IGDB already has (by Steam app id, or the same name) are left out; the rest go after IGDB's.
  const linked = new Set(
    games.flatMap((g) =>
      ((g.external_games ?? []) as Json[]).filter((e) => e.external_game_source === STEAM_SOURCE).map((e) => String(e.uid)),
    ),
  )
  const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9]/g, '')
  const names = new Set(results.map((r) => norm(r.title)))
  const steamOnly = [...(await steamHits), ...extra.steam]
    .filter((h, i, all) => all.findIndex((x) => x.steamAppId === h.steamAppId) === i)
    .filter((h) => !linked.has(String(h.steamAppId)) && !names.has(norm(h.title)))
    .map((h) => ({ ...h, mediaType: 'game' as const }))
  return json({ results: [...results, ...steamOnly.slice(0, 4)] })
}

// ─── Extra sources (all fail soft) ─────────────────────────────────────────

async function getJson(url: string, timeoutMs = 6000): Promise<Json | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), headers: { Accept: 'application/json' } })
    if (!res.ok) return null
    return await res.json()
  } catch {
    return null
  }
}

/** IsThereAnyDeal: Steam review %, Metacritic, Early Access, Steam user tags. */
async function itadInfo(steamAppId: string) {
  const key = await keyOrNull('ITAD_API_KEY')
  if (!key) return null
  const lookup = await getJson(`https://api.isthereanydeal.com/games/lookup/v1?key=${key}&appid=${steamAppId}`)
  const id = lookup?.game?.id
  if (!id) return null
  const info = await getJson(`https://api.isthereanydeal.com/games/info/v2?key=${key}&id=${id}`)
  if (!info) return null
  const review = (source: string) => ((info.reviews ?? []) as Json[]).find((r) => r.source === source)
  return {
    itadId: id as string,
    steamScore: (review('Steam')?.score as number | undefined) ?? null,
    steamReviews: (review('Steam')?.count as number | undefined) ?? null,
    metacritic: (review('Metascore')?.score as number | undefined) ?? null,
    earlyAccess: !!info.earlyAccess,
    tags: ((info.tags ?? []) as string[]).slice(0, 10),
  }
}

/** Steam store: categories (co-op etc.), genres (incl. "Early Access") and free-to-play. */
async function steamDetails(steamAppId: string) {
  const d = await getJson(`https://store.steampowered.com/api/appdetails?appids=${steamAppId}&l=english&filters=basic,categories,genres`)
  const data = d?.[steamAppId]?.success ? d[steamAppId].data : null
  if (!data) return null
  return {
    isFree: !!data.is_free,
    categories: ((data.categories ?? []) as Json[]).map((c) => c.description as string),
    genres: ((data.genres ?? []) as Json[]).map((g) => g.description as string),
    // Steam's own Early Access flag (genre id 70) — first-party, so it wins over other sources.
    earlyAccess: ((data.genres ?? []) as Json[]).some((g) => String(g.id) === '70' || g.description === 'Early Access'),
  }
}

const DECK: Record<number, string> = { 1: 'unsupported', 2: 'playable', 3: 'verified' }

/** Steam Deck compatibility: verified | playable | unsupported | unknown. */
async function steamDeck(steamAppId: string) {
  const d = await getJson(`https://store.steampowered.com/saleaction/ajaxgetdeckappcompatibilityreport?nAppID=${steamAppId}&l=english`)
  return DECK[d?.results?.resolved_category as number] ?? 'unknown'
}

// ─── Release date precision ────────────────────────────────────────────────

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

type Precision = 'day' | 'month' | 'quarter' | 'year' | 'tbd'

/** IGDB's human-readable date ("Mar 14, 2027", "Mar 2027", "Q2 2027", "2027", "TBD") → precision + label. */
function precisionOf(human: unknown): { precision: Precision; label: string | null } {
  const h = typeof human === 'string' ? human.trim() : ''
  if (!h || /^tb[ad]$/i.test(h)) return { precision: 'tbd', label: 'TBA' }
  if (/^Q[1-4] \d{4}$/i.test(h)) return { precision: 'quarter', label: h.toUpperCase() }
  if (/^\d{4}$/.test(h)) return { precision: 'year', label: h }
  const m = h.match(/^([A-Za-z]{3,9}) (\d{4})$/)
  if (m) {
    const month = MONTHS.find((x) => x.toLowerCase().startsWith(m[1].slice(0, 3).toLowerCase()))
    return { precision: 'month', label: `${month ?? m[1]} ${m[2]}` }
  }
  return { precision: 'day', label: null }
}

/**
 * The game's release dates (PC ones when there are any). Fetched separately and best-effort, so a problem here
 * never stops a game being added. Tries with release status (Early Access / Full Release …), then without.
 */
async function releaseDates(igdbId: number): Promise<Json[]> {
  for (const fields of ['date,human,platform,status.name', 'date,human,platform']) {
    try {
      const rows = await igdb('release_dates', `fields ${fields}; where game = ${igdbId}; limit 100;`)
      const pc = rows.filter((r) => r.platform === PC)
      return (pc.length ? pc : rows).sort((a, b) => (a.date ?? Infinity) - (b.date ?? Infinity))
    } catch {
      // try the next field set
    }
  }
  return []
}

export interface Milestone {
  /** early_access = Early Access launch; release = full release (1.0 when it follows Early Access). */
  kind: 'early_access' | 'release'
  date: string | null
  precision: Precision
  label: string | null
}

const SKIP_STATUS = /alpha|beta|offline|cancel|advanced access/i

/** The Early Access launch (if any) and the full release, each the earliest matching date. */
function milestonesOf(dates: Json[]): Milestone[] {
  const toMilestone = (kind: Milestone['kind'], r: Json | undefined): Milestone | null => {
    if (!r) return null
    const { precision, label } = precisionOf(r.human)
    const date = typeof r.date === 'number' ? new Date(r.date * 1000).toISOString().slice(0, 10) : null
    return { kind, date: precision === 'tbd' ? null : date, precision: date ? precision : 'tbd', label }
  }
  const status = (r: Json) => (typeof r.status?.name === 'string' ? (r.status.name as string) : '')
  const ea = dates.find((r) => /early access/i.test(status(r)))
  const full = dates.find((r) => !/early access/i.test(status(r)) && !SKIP_STATUS.test(status(r)))
  return [toMilestone('early_access', ea), toMilestone('release', full)].filter((m): m is Milestone => !!m)
}

// ─── Time to beat ──────────────────────────────────────────────────────────

/**
 * IGDB's player-submitted completion times (seconds) → hours, one decimal. Best-effort: null when IGDB has none
 * or the lookup fails. A "100%" time more than 5× the normal one is treated as an outlier and dropped.
 */
async function timeToBeat(igdbId: number): Promise<Json | null> {
  try {
    const [t] = await igdb('game_time_to_beats', `fields hastily,normally,completely,count; where game_id = ${igdbId};`)
    if (!t) return null
    const hours = (sec: unknown) => (typeof sec === 'number' && sec > 0 ? Math.round(sec / 360) / 10 : null)
    const rushed = hours(t.hastily)
    const normal = hours(t.normally)
    let full = hours(t.completely)
    if (full != null && normal != null && full > normal * 5) full = null
    if (rushed == null && normal == null && full == null) return null
    return { rushed, normal, full, players: typeof t.count === 'number' ? t.count : null }
  } catch {
    return null
  }
}

/** Early Access launched (on or before today) and the full release hasn't happened yet (or has no date). */
function inEarlyAccessByDates(milestones: Milestone[], today: string): boolean {
  const ea = milestones.find((m) => m.kind === 'early_access')
  const full = milestones.find((m) => m.kind === 'release')
  if (!ea?.date || ea.date > today) return false
  return !full || !full.date || full.date > today
}

// ─── Add / refresh ─────────────────────────────────────────────────────────

async function add(igdbId: number) {
  const [g] = await igdb(
    'games',
    `fields name,summary,first_release_date,cover.image_id,artworks.image_id,screenshots.image_id,genres.name,themes.name,game_modes.name,player_perspectives.name,multiplayer_modes.*,involved_companies.company.name,involved_companies.developer,involved_companies.publisher,external_games.uid,external_games.external_game_source,url; where id = ${igdbId};`,
  )
  if (!g) throw new HttpError(404, 'igdb_not_found')

  const steamAppId: string | null = ((g.external_games ?? []) as Json[]).find((e) => e.external_game_source === STEAM_SOURCE)?.uid ?? null
  // GOG product id (for the GOG Galaxy link and the GOG profile check).
  const gogId: string | null = ((g.external_games ?? []) as Json[]).find((e) => e.external_game_source === GOG_SOURCE)?.uid ?? null
  const [itad, steam, deck] = steamAppId
    ? await Promise.all([itadInfo(steamAppId), steamDetails(steamAppId), steamDeck(steamAppId)])
    : [null, null, 'unknown']

  // Co-op / multiplayer: IGDB multiplayer modes (PC entry preferred) + Steam categories.
  const mm = (((g.multiplayer_modes ?? []) as Json[]).find((m) => m.platform === PC) ?? (g.multiplayer_modes ?? [])[0]) as Json | undefined
  const cats = new Set(steam?.categories ?? [])
  const modes = ((g.game_modes ?? []) as Json[]).map((m) => m.name as string)
  const multiplayer = {
    online_coop: !!mm?.onlinecoop || cats.has('Online Co-op'),
    local_coop: !!mm?.offlinecoop || cats.has('Shared/Split Screen Co-op') || cats.has('Local Co-op'),
    split_screen: !!mm?.splitscreen || cats.has('Shared/Split Screen') || cats.has('Shared/Split Screen Co-op'),
    pvp: cats.has('Online PvP') || cats.has('PvP') || cats.has('Shared/Split Screen PvP'),
    online_max: (mm?.onlinecoopmax ?? mm?.onlinemax ?? null) as number | null,
    single_player: modes.includes('Single player') || cats.has('Single-player'),
  }

  const releaseIso = g.first_release_date ? new Date(g.first_release_date * 1000).toISOString().slice(0, 10) : null
  const [dates, ttb] = await Promise.all([releaseDates(g.id as number), timeToBeat(g.id as number)])
  const milestones = milestonesOf(dates)
  // Precision of the first release (the date IGDB's first_release_date points at).
  const { precision: releasePrecision, label: releaseLabel } = dates.length
    ? precisionOf(dates[0].human)
    : { precision: (releaseIso ? 'day' : 'tbd') as Precision, label: null }
  const companies = (g.involved_companies ?? []) as Json[]
  const art = (g.artworks?.[0] ?? g.screenshots?.[0])?.image_id
  const igdbGenres = ((g.genres ?? []) as Json[]).map((x) => x.name as string)
  const nowIso = new Date().toISOString()

  const row = {
    media_type: 'game',
    source: 'igdb',
    source_id: String(g.id),
    title: g.name as string,
    year: releaseIso ? Number(releaseIso.slice(0, 4)) : null,
    cover_url: igdbImage(g.cover?.image_id, 't_cover_big'),
    backdrop_url: igdbImage(art, 't_1080p'),
    // Steam user tags (e.g. Roguelike, ARPG) are the useful "genres" for filtering; IGDB's as a fallback.
    genres: itad?.tags?.length ? itad.tags.slice(0, 6) : igdbGenres,
    external_ids: { igdb_id: g.id, steam_appid: steamAppId, gog_id: gogId, itad_id: itad?.itadId ?? null },
    ratings: {
      ...(itad?.steamScore != null ? { steam: itad.steamScore, steam_reviews: itad.steamReviews } : {}),
      ...(itad?.metacritic != null ? { metacritic: String(itad.metacritic) } : {}),
      scores_checked_at: nowIso,
    },
    metadata: {
      overview: g.summary ?? null,
      developer: companies
        .filter((c) => c.developer)
        .map((c) => c.company?.name)
        .filter(Boolean),
      publisher: companies
        .filter((c) => c.publisher)
        .map((c) => c.company?.name)
        .filter(Boolean),
      igdb_genres: igdbGenres,
      themes: ((g.themes ?? []) as Json[]).map((x) => x.name),
      game_modes: modes,
      perspectives: ((g.player_perspectives ?? []) as Json[]).map((x) => x.name),
      multiplayer,
      tags: itad?.tags ?? [],
      // Early Access: Steam's flag, IsThereAnyDeal's, or the release dates (Early Access launched, 1.0 still to come).
      early_access: !!(steam?.earlyAccess || itad?.earlyAccess || inEarlyAccessByDates(milestones, nowIso.slice(0, 10))),
      steam_genres: steam?.genres ?? [],
      is_free: steam?.isFree ?? false,
      steam_deck: deck,
      steam_categories: steam?.categories ?? [],
      steam_url: steamAppId ? `https://store.steampowered.com/app/${steamAppId}/` : null,
      igdb_url: g.url ?? null,
      // Unreleased per IGDB → treat like a pre-release title.
      status: (releaseIso && releaseIso > nowIso.slice(0, 10)) || (!releaseIso && releasePrecision === 'tbd') ? 'Upcoming' : 'Released',
      // How exact the release date is (IGDB stores "2027" as Dec 31, 2027): day | month | quarter | year | tbd.
      release_precision: releasePrecision,
      release_label: releasePrecision === 'day' ? null : releaseLabel,
      // Early Access launch and full release (1.0), for the Waitlist and calendar feeds.
      release_milestones: milestones,
      // Hours to finish: rushed / normal / 100%, from IGDB players (null = no data yet).
      time_to_beat: ttb,
    },
    release_date: releaseIso,
    refreshed_at: nowIso,
  }

  if (steamAppId) await adoptSteamOnly(steamAppId, g.id)
  const { data, error } = await admin().from('titles').upsert(row, { onConflict: 'media_type,source,source_id' }).select().single()
  if (error) {
    console.error(error)
    throw new HttpError(500, 'title_save_failed')
  }
  return json({ title: data })
}

/**
 * A game saved from Steam alone (IGDB didn't link it to Steam then) becomes the IGDB game once IGDB knows it: the
 * same row, so everyone's library entry, prices and notifications stay with it, and the game is never in a library
 * twice (once from Steam, once from IGDB). Left alone if the IGDB game is already saved separately.
 */
async function adoptSteamOnly(steamAppId: string, igdbId: number) {
  const db = admin()
  const { data: steamOnly } = await db
    .from('titles')
    .select('id')
    .eq('media_type', 'game')
    .eq('source', 'steam')
    .eq('source_id', String(steamAppId))
    .maybeSingle()
  if (!steamOnly) return
  const { data: saved } = await db
    .from('titles')
    .select('id')
    .eq('media_type', 'game')
    .eq('source', 'igdb')
    .eq('source_id', String(igdbId))
    .maybeSingle()
  if (saved) return
  const { error } = await db
    .from('titles')
    .update({ source: 'igdb', source_id: String(igdbId) })
    .eq('id', steamOnly.id)
  if (error) console.error(error)
}

/** A game only Steam knows: built from Steam's store, plus IsThereAnyDeal's scores and tags when it has them. */
async function addFromSteam(appId: number) {
  // IGDB knows it now (it's saved with this Steam app id): that's the game, not a second Steam-only copy.
  const { data: known } = await admin()
    .from('titles')
    .select()
    .eq('media_type', 'game')
    .eq('source', 'igdb')
    .eq('external_ids->>steam_appid', String(appId))
    .limit(1)
    .maybeSingle()
  if (known) return json({ title: known })
  // IGDB has linked it to Steam since it was saved: save it as the IGDB game (which takes over the Steam-only row).
  const match = (await igdbForStore(STEAM_SOURCE, [String(appId)])).get(String(appId))
  if (match) return add(match.id)
  const item = await steamItem(appId)
  if (!item) throw new HttpError(404, 'steam_not_found')
  const itad = await itadInfo(String(appId))
  const row = steamRow(item, itad)
  // ITAD's Early Access flag can confirm one Steam hasn't set yet.
  if (itad?.earlyAccess) row.metadata.early_access = true
  const { data, error } = await admin().from('titles').upsert(row, { onConflict: 'media_type,source,source_id' }).select().single()
  if (error) {
    console.error(error)
    throw new HttpError(500, 'title_save_failed')
  }
  return json({ title: data })
}

/** Trailers and IGDB's similar games (PC, or no platform listed yet), for the title page. */
async function extras(igdbId: number) {
  const [g] = await igdb(
    'games',
    `fields videos.video_id,videos.name,similar_games.name,similar_games.cover.image_id,similar_games.first_release_date,similar_games.platforms; where id = ${igdbId};`,
  )
  if (!g) throw new HttpError(404, 'igdb_not_found')
  const videos = ((g.videos ?? []) as Json[])
    .filter((v) => typeof v.video_id === 'string')
    // Trailers first; IGDB also lists gameplay videos and interviews.
    .sort((a, b) => Number(!/trailer/i.test(a.name ?? '')) - Number(!/trailer/i.test(b.name ?? '')))
    .slice(0, 6)
    .map((v) => ({ key: v.video_id as string, name: (v.name as string) || 'Trailer' }))
  const similar = ((g.similar_games ?? []) as Json[])
    .filter((s) => s.cover?.image_id && (!s.platforms || (s.platforms as number[]).includes(PC)))
    .slice(0, 12)
    .map((s) => ({
      mediaType: 'game',
      source: 'igdb',
      sourceId: String(s.id),
      title: s.name as string,
      year: s.first_release_date ? new Date(s.first_release_date * 1000).getUTCFullYear() : null,
      posterUrl: igdbImage(s.cover.image_id, 't_cover_big'),
    }))
  return json({ videos, similar })
}

// ─── Popular (the setup guide and the empty Home) ──────────────────────────

const DAY = 86_400_000
/**
 * IGDB popularity type 2: how many people marked a game Want to Play on IGDB. Compared live (Dec 8, 2026) with
 * type 1 (visits: DLC, novelty and adult games), 3 (playing) and 5 (Steam's 24-hour peak players: mostly old
 * free-to-play shooters), it's the list of games people want to get to, which is what On Deck is for.
 */
const WANT_TO_PLAY = 2
let popularCache: { at: number; results: Json[] } | null = null
/** IGDB game types that are a whole game: main game, standalone expansion, remake, remaster, expanded game (not DLC). */
const MAIN_GAMES = '0,4,8,9,10'
/** IGDB's Erotic theme: left out of popular picks. */
const EROTIC = 42

async function popular() {
  if (popularCache && Date.now() - popularCache.at < DAY) return json({ results: popularCache.results })
  const ranked = await igdb(
    'popularity_primitives',
    `fields game_id,value; where popularity_type = ${WANT_TO_PLAY}; sort value desc; limit 100;`,
  )
  const ids = ranked.map((r) => Number(r.game_id)).filter((n) => Number.isInteger(n) && n > 0)
  if (!ids.length) return json({ results: [] })
  const games = await igdb(
    'games',
    `fields name,first_release_date,cover.image_id; where id = (${ids.join(',')}) & platforms = (${PC}) & cover != null & version_parent = null & game_type = (${MAIN_GAMES}) & themes != (${EROTIC}); limit 100;`,
  )
  const byId = new Map(games.map((g) => [Number(g.id), g]))
  const results = ids
    .map((id) => byId.get(id))
    .filter((g): g is Json => !!g)
    .slice(0, 12)
    .map((g) => ({
      mediaType: 'game',
      source: 'igdb',
      sourceId: String(g.id),
      title: g.name as string,
      year: g.first_release_date ? new Date(g.first_release_date * 1000).getUTCFullYear() : null,
      posterUrl: igdbImage(g.cover.image_id, 't_cover_big'),
    }))
  popularCache = { at: Date.now(), results }
  return json({ results })
}

serve(async (req) => {
  if (req.method !== 'POST') throw new HttpError(405, 'method_not_allowed')
  await requireUser(req)
  const body = (await req.json().catch(() => null)) as Json | null
  if (body?.action === 'search' && typeof body.query === 'string') return search(body.query, limitOf(body.limit), body.fuzzy === true)
  if (body?.action === 'add' && body.steamAppId != null) {
    const appId = Number(body.steamAppId)
    if (!Number.isInteger(appId) || appId <= 0) throw new HttpError(400, 'bad_steam_app_id')
    return addFromSteam(appId)
  }
  if (body?.action === 'popular') return popular()
  if (body?.action === 'extras') {
    const id = Number(body.igdbId)
    if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'bad_igdb_id')
    return extras(id)
  }
  if (body?.action === 'add') {
    const id = Number(body.igdbId)
    if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'bad_igdb_id')
    return add(id)
  }
  throw new HttpError(400, 'unknown_action')
})
