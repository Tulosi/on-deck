// Import pickers (docs/ROADMAP.md → Group F). Builds the candidate lists the user picks from; adding is done by
// the app through the normal add path. Caller must be signed in.
//   POST { action: 'steam' } → candidates from the linked Steam account: games played + the wishlist
//   POST { action: 'plex' }  → candidates from the user's Plex watch history: shows and movies they've watched
//   POST { action: 'jellyfin' } → the same from the user's linked Jellyfin server
//   POST { action: 'steam_new' } → ongoing Steam sync (Group F2): games newly found in the user's Steam library
//                                  that haven't been answered yet (only when the user switched sync on)
//   POST { action: 'steam_seen', appids } → marks Steam games as answered (added or skipped)
//   POST { action: 'gog' } → candidates from the linked GOG profile: games on it (no wishlist: it isn't public)
//   POST { action: 'gog_new' } / { action: 'gog_seen', ids } → the same ongoing sync as Steam's, for GOG
//   POST { action: 'plex_recent' } → the most recently watched Plex titles that aren't in the library (or
//                                    skipped before), newest first, up to 20 — for Home's prompt
//   POST { action: 'jellyfin_recent' } → the same from the linked Jellyfin or Emby server
// Each candidate: { key, source, sourceId, mediaType, title, year, poster, group, detail, suggested, sortValue }
//   key: "game:igdb:<id>" / "movie:tmdb:<id>" / "tv:tmdb:<id>" (same as the app's sourceKey)
// Suggested (pre-ticked in the picker; the user can still change anything):
//   Steam / GOG: top 20 most-played games last played within 2 years (by playtime)
//   TV:    top 20 shows watched within 2 years (by episodes watched)
//   Movies: top 20 watched within 2 years, by rating: Plex's IMDb rating when the server stores it, else TMDB's
//           audience score (many Plex setups don't store IMDb ratings)
import { admin, HttpError, json, requireUser, serve } from '../_shared/http.ts'
import { GOG_SOURCE, igdbForStore, STEAM_SOURCE } from '../_shared/igdb.ts'
import { gogLibrary } from '../_shared/gog.ts'
import { readIntegration } from '../_shared/integrations.ts'
import { JellyfinError, productName, recentlyWatched, watchedHistory } from '../_shared/jellyfinApi.ts'
import { loadIntegration } from '../_shared/plex.ts'
import { plexGet, servers } from '../_shared/plexServers.ts'
import { key } from '../_shared/keys.ts'

// deno-lint-ignore no-explicit-any
type Json = Record<string, any>

interface Candidate {
  key: string
  source: 'igdb' | 'tmdb'
  sourceId: string
  mediaType: 'game' | 'movie' | 'tv'
  title: string
  year: number | null
  poster: string | null
  group: string
  detail: string
  suggested: boolean
  /** For ordering within a group (playtime minutes, episodes watched, last-watched time …). */
  sortValue: number
  /** Steam app id (Steam candidates). */
  appid?: string
  /** GOG product id (GOG candidates). */
  gogId?: string
}

const TWO_YEARS_MS = 2 * 365 * 86_400_000
const SUGGEST = 20

async function getJson(url: string, timeout = 10000): Promise<Json | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeout), headers: { Accept: 'application/json' } })
    return res.ok ? await res.json() : null
  } catch {
    return null
  }
}

const hours = (min: number) => (min < 60 ? `${min} min played` : `${Math.round(min / 60)} h played`)
const monthYear = (ms: number) => new Date(ms).toLocaleDateString('en-US', { month: 'short', year: 'numeric' })

/** "media:source:id" for every title in the user's library (archived included). */
/**
 * What's in the library: each title's key ("game:igdb:<id>" …), plus "steam:<appid>" and "gog:<id>" for games, so a
 * game saved from Steam alone (before IGDB linked it) still counts when the same game turns up through IGDB.
 */
async function libraryKeys(userId: string): Promise<Set<string>> {
  const { data } = await admin()
    .from('user_items')
    .select('title:titles(media_type, source, source_id, external_ids)')
    .eq('user_id', userId)
  const out = new Set<string>()
  for (const r of (data ?? []) as unknown as Json[]) {
    out.add(`${r.title?.media_type}:${r.title?.source}:${r.title?.source_id}`)
    if (r.title?.external_ids?.steam_appid) out.add(`steam:${r.title.external_ids.steam_appid}`)
    if (r.title?.external_ids?.gog_id) out.add(`gog:${r.title.external_ids.gog_id}`)
  }
  return out
}

async function skippedKeys(userId: string): Promise<Set<string>> {
  const { data } = await admin().from('import_skips').select('key').eq('user_id', userId)
  return new Set(((data ?? []) as Json[]).map((r) => r.key as string))
}

// ─── Steam ─────────────────────────────────────────────────────────────────

const igdbForSteam = (appIds: string[]) => igdbForStore(STEAM_SOURCE, appIds)

async function steamCandidates(steamId: string) {
  const steamKey = await key('STEAM_API_KEY')
  const [owned, wish] = await Promise.all([
    getJson(
      `https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/?key=${steamKey}&steamid=${steamId}&include_played_free_games=1&include_appinfo=1`,
    ),
    getJson(`https://api.steampowered.com/IWishlistService/GetWishlist/v1/?key=${steamKey}&steamid=${steamId}`),
  ])
  if (!Array.isArray(owned?.response?.games)) return { candidates: [], note: 'private' as const }

  const now = Date.now()
  const played = (owned.response.games as Json[])
    .map((g) => ({
      appid: String(g.appid),
      name: g.name as string,
      minutes: Number(g.playtime_forever ?? 0) || 0,
      last: Number(g.rtime_last_played) > 0 ? Number(g.rtime_last_played) * 1000 : 0,
    }))
    .filter((g) => g.minutes > 0)
  const wishlist = ((wish?.response?.items ?? []) as Json[]).map((w) => ({
    appid: String(w.appid),
    added: Number(w.date_added) * 1000 || 0,
    priority: Number(w.priority ?? 0),
  }))
  const ownedIds = new Set(played.map((g) => g.appid))
  const igdbOf = await igdbForSteam([...new Set([...played.map((g) => g.appid), ...wishlist.map((w) => w.appid)])])

  // Suggested: most played among games last played within 2 years.
  const suggested = new Set(
    played
      .filter((g) => g.last && now - g.last < TWO_YEARS_MS)
      .sort((a, b) => b.minutes - a.minutes)
      .slice(0, SUGGEST)
      .map((g) => g.appid),
  )

  const candidates: Candidate[] = []
  let unmatched = 0
  for (const g of played) {
    const m = igdbOf.get(g.appid)
    if (!m) {
      unmatched++
      continue
    }
    candidates.push({
      key: `game:igdb:${m.id}`,
      source: 'igdb',
      sourceId: String(m.id),
      mediaType: 'game',
      title: m.name,
      year: m.year,
      poster: m.cover ?? `https://cdn.cloudflare.steamstatic.com/steam/apps/${g.appid}/library_600x900.jpg`,
      group: 'Played on Steam',
      detail: `${hours(g.minutes)}${g.last ? ` · last ${monthYear(g.last)}` : ''}`,
      suggested: suggested.has(g.appid),
      sortValue: g.minutes,
      appid: g.appid,
    })
  }
  for (const w of wishlist) {
    if (ownedIds.has(w.appid)) continue
    const m = igdbOf.get(w.appid)
    if (!m) {
      unmatched++
      continue
    }
    candidates.push({
      key: `game:igdb:${m.id}`,
      source: 'igdb',
      sourceId: String(m.id),
      mediaType: 'game',
      title: m.name,
      year: m.year,
      poster: m.cover ?? `https://cdn.cloudflare.steamstatic.com/steam/apps/${w.appid}/library_600x900.jpg`,
      group: 'Steam wishlist',
      detail: w.added ? `Wishlisted ${monthYear(w.added)}` : 'On your wishlist',
      suggested: false,
      sortValue: -w.priority,
      appid: w.appid,
    })
  }
  return { candidates, unmatched }
}

// ─── Ongoing Steam sync ────────────────────────────────────────────────────

async function steamNew(userId: string) {
  const db = admin()
  const { data: p } = await db.from('profiles').select('steam_id, steam_sync, steam_seen_appids').eq('user_id', userId).maybeSingle()
  if (!p?.steam_id || !p.steam_sync) return { candidates: [] }
  const owned = await getJson(
    `https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/?key=${await key('STEAM_API_KEY')}&steamid=${p.steam_id}&include_played_free_games=1&include_appinfo=0`,
  )
  if (!Array.isArray(owned?.response?.games)) return { candidates: [], note: 'private' as const }
  const games = (owned.response.games as Json[]).map((g) => ({
    appid: String(g.appid),
    minutes: Number(g.playtime_forever ?? 0) || 0,
    last: Number(g.rtime_last_played) > 0 ? Number(g.rtime_last_played) * 1000 : 0,
  }))
  // First check since sync was switched on: everything owned now is the baseline.
  if (!Array.isArray(p.steam_seen_appids)) {
    await db
      .from('profiles')
      .update({ steam_seen_appids: games.map((g) => g.appid) })
      .eq('user_id', userId)
    return { candidates: [] }
  }
  const seen = new Set(p.steam_seen_appids as string[])
  const fresh = games.filter((g) => !seen.has(g.appid))
  if (!fresh.length) return { candidates: [] }

  const [igdbOf, lib] = await Promise.all([igdbForSteam(fresh.map((g) => g.appid)), libraryKeys(userId)])
  const autoSeen: string[] = [] // nothing to ask: not on IGDB, or already in the library
  const candidates: Candidate[] = []
  for (const g of fresh) {
    const m = igdbOf.get(g.appid)
    const key = m ? `game:igdb:${m.id}` : ''
    if (!m || lib.has(key) || lib.has(`steam:${g.appid}`)) {
      autoSeen.push(g.appid)
      continue
    }
    candidates.push({
      key,
      source: 'igdb',
      sourceId: String(m.id),
      mediaType: 'game',
      title: m.name,
      year: m.year,
      poster: m.cover ?? `https://cdn.cloudflare.steamstatic.com/steam/apps/${g.appid}/library_600x900.jpg`,
      group: 'New on Steam',
      detail: g.minutes ? hours(g.minutes) : 'Not played yet',
      suggested: false,
      sortValue: g.minutes,
      appid: g.appid,
    })
  }
  if (autoSeen.length) await markSteamSeen(userId, autoSeen)
  return { candidates }
}

async function markSteamSeen(userId: string, appids: string[]) {
  const db = admin()
  const { data: p } = await db.from('profiles').select('steam_seen_appids').eq('user_id', userId).maybeSingle()
  const next = [...new Set([...((p?.steam_seen_appids as string[] | null) ?? []), ...appids])]
  await db.from('profiles').update({ steam_seen_appids: next }).eq('user_id', userId)
}

// ─── GOG ───────────────────────────────────────────────────────────────────

async function gogCandidates(username: string) {
  const lib = await gogLibrary(username)
  if (!lib.ok) {
    if (lib.reason === 'private') return { candidates: [], note: 'private' as const }
    throw new HttpError(502, `gog_${lib.reason}`)
  }
  const games = [...lib.games.values()]
  const igdbOf = await igdbForStore(
    GOG_SOURCE,
    games.map((g) => g.id),
  )
  const now = Date.now()
  const lastMs = (g: { lastPlayed: string | null }) => (g.lastPlayed ? Date.parse(g.lastPlayed) || 0 : 0)
  const suggested = new Set(
    games
      .filter((g) => g.minutes > 0 && lastMs(g) && now - lastMs(g) < TWO_YEARS_MS)
      .sort((a, b) => b.minutes - a.minutes)
      .slice(0, SUGGEST)
      .map((g) => g.id),
  )
  const candidates: Candidate[] = []
  let unmatched = 0
  for (const g of games) {
    const m = igdbOf.get(g.id)
    if (!m) {
      unmatched++
      continue
    }
    const last = lastMs(g)
    candidates.push({
      key: `game:igdb:${m.id}`,
      source: 'igdb',
      sourceId: String(m.id),
      mediaType: 'game',
      title: m.name,
      year: m.year,
      poster: m.cover ?? g.image,
      group: g.minutes > 0 ? 'Played on GOG' : 'On GOG, not played',
      detail: g.minutes > 0 ? `${hours(g.minutes)}${last ? ` · last ${monthYear(last)}` : ''}` : 'Not played yet',
      suggested: suggested.has(g.id),
      sortValue: g.minutes,
      gogId: g.id,
    })
  }
  return { candidates, unmatched }
}

async function gogNew(userId: string) {
  const db = admin()
  const { data: p } = await db.from('profiles').select('gog_username, gog_sync, gog_seen_ids').eq('user_id', userId).maybeSingle()
  if (!p?.gog_username || !p.gog_sync) return { candidates: [] }
  const lib = await gogLibrary(p.gog_username)
  if (!lib.ok) return { candidates: [], ...(lib.reason === 'private' ? { note: 'private' as const } : {}) }
  const games = [...lib.games.values()]
  // First check since sync was switched on: everything owned now is the baseline.
  if (!Array.isArray(p.gog_seen_ids)) {
    await db
      .from('profiles')
      .update({ gog_seen_ids: games.map((g) => g.id) })
      .eq('user_id', userId)
    return { candidates: [] }
  }
  const seen = new Set(p.gog_seen_ids as string[])
  const fresh = games.filter((g) => !seen.has(g.id))
  if (!fresh.length) return { candidates: [] }

  const [igdbOf, lib2] = await Promise.all([
    igdbForStore(
      GOG_SOURCE,
      fresh.map((g) => g.id),
    ),
    libraryKeys(userId),
  ])
  const autoSeen: string[] = [] // nothing to ask: not on IGDB, or already in the library
  const candidates: Candidate[] = []
  for (const g of fresh) {
    const m = igdbOf.get(g.id)
    const key = m ? `game:igdb:${m.id}` : ''
    if (!m || lib2.has(key) || lib2.has(`gog:${g.id}`)) {
      autoSeen.push(g.id)
      continue
    }
    candidates.push({
      key,
      source: 'igdb',
      sourceId: String(m.id),
      mediaType: 'game',
      title: m.name,
      year: m.year,
      poster: m.cover ?? g.image,
      group: 'New on GOG',
      detail: g.minutes ? hours(g.minutes) : 'Not played yet',
      suggested: false,
      sortValue: g.minutes,
      gogId: g.id,
    })
  }
  if (autoSeen.length) await markGogSeen(userId, autoSeen)
  return { candidates }
}

async function markGogSeen(userId: string, ids: string[]) {
  const db = admin()
  const { data: p } = await db.from('profiles').select('gog_seen_ids').eq('user_id', userId).maybeSingle()
  const next = [...new Set([...((p?.gog_seen_ids as string[] | null) ?? []), ...ids])]
  await db.from('profiles').update({ gog_seen_ids: next }).eq('user_id', userId)
}

// ─── Plex ──────────────────────────────────────────────────────────────────

const tmdbIdOf = (item: Json): number | null => {
  const g = ((item?.Guid ?? []) as { id: string }[]).find((x) => x.id.startsWith('tmdb://'))
  return g ? Number(g.id.slice(7)) || null : null
}

/** TMDB poster and score for a title (posters can't come from Plex: that would expose the server token). */
async function tmdbBasics(mediaType: 'movie' | 'tv', id: number): Promise<{ poster: string | null; score: number | null }> {
  let d: Json | null = null
  try {
    const res = await fetch(`https://api.themoviedb.org/3/${mediaType}/${id}?language=en-US`, {
      headers: { Authorization: `Bearer ${await key('TMDB_READ_TOKEN')}`, accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
    })
    d = res.ok ? await res.json() : null
  } catch {
    d = null
  }
  return d
    ? {
        poster: d.poster_path ? `https://image.tmdb.org/t/p/w342${d.poster_path}` : null,
        score: typeof d.vote_average === 'number' ? d.vote_average : null,
      }
    : { poster: null, score: null }
}

interface PlexRaw {
  mediaType: 'movie' | 'tv'
  tmdbId: number
  title: string
  year: number | null
  last: number
  watched: number // episodes (TV) or plays (movie)
  total: number // episodes (TV)
  imdbRating: number | null
}

/**
 * Watched movies and shows across the user's Plex servers, most recently watched first per section, keyed
 * "movie:tmdb:<id>" / "tv:tmdb:<id>". `pageSize`/`maxPages` limit how far back each section is read.
 */
async function plexWatched(userId: string, plexToken: string, pageSize = 300, maxPages = 17): Promise<Map<string, PlexRaw>> {
  const list = await servers(`on-deck-${userId}`, plexToken)
  const raw = new Map<string, PlexRaw>()
  for (const server of list) {
    for (const uri of server.uris) {
      const sections = await plexGet(uri, '/library/sections', server.token)
      if (sections === null) continue // try the next connection
      for (const sec of (sections?.MediaContainer?.Directory ?? []) as Json[]) {
        if (sec.type !== 'movie' && sec.type !== 'show') continue
        // Most recently watched first, in pages; stop at the first never-watched title (big libraries are slow
        // to list in full).
        const watchedItems: Json[] = []
        for (let page = 0; page < maxPages; page++) {
          const res = await plexGet(
            uri,
            `/library/sections/${sec.key}/all?includeGuids=1&sort=lastViewedAt:desc&X-Plex-Container-Start=${page * pageSize}&X-Plex-Container-Size=${pageSize}`,
            server.token,
            20000,
          )
          const rows = (res?.MediaContainer?.Metadata ?? []) as Json[]
          const seen = rows.filter((r) => Number(r.lastViewedAt ?? 0) > 0)
          watchedItems.push(...seen)
          if (rows.length < pageSize || seen.length < rows.length) break
        }
        for (const it of watchedItems) {
          const tmdbId = tmdbIdOf(it)
          if (!tmdbId) continue
          const isShow = sec.type === 'show'
          const watched = isShow ? Number(it.viewedLeafCount ?? 0) : Number(it.viewCount ?? 0)
          if (watched <= 0) continue
          const mediaType = isShow ? 'tv' : 'movie'
          const key = `${mediaType}:tmdb:${tmdbId}`
          const imdb = String(it.ratingImage ?? '').startsWith('imdb')
            ? Number(it.rating)
            : String(it.audienceRatingImage ?? '').startsWith('imdb')
              ? Number(it.audienceRating)
              : null
          const prev = raw.get(key)
          const last = Number(it.lastViewedAt ?? 0) * 1000
          if (!prev || last > prev.last) {
            raw.set(key, {
              mediaType,
              tmdbId,
              // Plex sometimes keeps the year in the title ("Bluey (2018)").
              title: String(it.title).replace(/\s*\((19|20)\d{2}\)\s*$/, ''),
              year: typeof it.year === 'number' ? it.year : null,
              last,
              watched,
              total: Number(it.leafCount ?? 0),
              imdbRating: Number.isFinite(imdb) ? imdb : null,
            })
          }
        }
      }
      break // this server answered; don't repeat it through another connection
    }
  }
  return raw
}

/** TMDB posters / scores for Plex titles, 10 at a time. */
async function basicsFor(items: PlexRaw[]) {
  const basics = new Map<string, { poster: string | null; score: number | null }>()
  for (let i = 0; i < items.length; i += 10) {
    await Promise.all(
      items.slice(i, i + 10).map(async (r) => basics.set(`${r.mediaType}:${r.tmdbId}`, await tmdbBasics(r.mediaType, r.tmdbId))),
    )
  }
  return basics
}

async function plexRecent(userId: string) {
  const integ = await loadIntegration(userId)
  if (!integ.plexToken) return { candidates: [], note: 'not_linked' as const }
  const [raw, lib, skips] = await Promise.all([plexWatched(userId, integ.plexToken, 40, 1), libraryKeys(userId), skippedKeys(userId)])
  const items = [...raw.entries()]
    .filter(([k]) => !lib.has(k) && !skips.has(k))
    .map(([, r]) => r)
    .sort((a, b) => b.last - a.last)
    .slice(0, 20)
  const basics = await basicsFor(items)
  const candidates: Candidate[] = items.map((r) => ({
    key: `${r.mediaType}:tmdb:${r.tmdbId}`,
    source: 'tmdb',
    sourceId: String(r.tmdbId),
    mediaType: r.mediaType,
    title: r.title,
    year: r.year,
    poster: basics.get(`${r.mediaType}:${r.tmdbId}`)?.poster ?? null,
    group: r.mediaType === 'tv' ? 'Shows you’ve watched on Plex' : 'Movies you’ve watched on Plex',
    detail: r.last ? `Watched ${new Date(r.last).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}` : 'Watched',
    suggested: false,
    sortValue: r.last,
  }))
  return { candidates }
}

/** Home's prompt for Jellyfin or Emby: as plexRecent. */
async function jellyfinRecent(userId: string) {
  const data = await readIntegration(userId, 'jellyfin_url, jellyfin_token, jellyfin_user_id, jellyfin_product')
  if (!data?.jellyfin_url || !data.jellyfin_token || !data.jellyfin_user_id) return { candidates: [], note: 'not_linked' as const }
  let recent
  try {
    recent = await recentlyWatched(
      { url: data.jellyfin_url, token: data.jellyfin_token, deviceId: `on-deck-${userId}`, product: data.jellyfin_product },
      data.jellyfin_user_id,
    )
  } catch (e) {
    if (e instanceof JellyfinError) throw new HttpError(e.status, e.code)
    throw e
  }
  const [lib, skips] = await Promise.all([libraryKeys(userId), skippedKeys(userId)])
  const seen = new Set<string>()
  const items = recent
    .map((t) => ({ ...t, key: `${t.kind}:tmdb:${t.tmdbId}` }))
    .filter((t) => !lib.has(t.key) && !skips.has(t.key) && !seen.has(t.key) && seen.add(t.key))
    .slice(0, 20)
  const basics = await basicsFor(
    items.map((t) => ({
      mediaType: t.kind,
      tmdbId: t.tmdbId,
      title: t.title,
      year: t.year,
      last: t.last,
      watched: 0,
      total: 0,
      imdbRating: null,
    })),
  )
  const server = productName(data.jellyfin_product)
  const candidates: Candidate[] = items.map((t) => ({
    key: t.key,
    source: 'tmdb',
    sourceId: String(t.tmdbId),
    mediaType: t.kind,
    title: t.title,
    year: t.year,
    poster: basics.get(`${t.kind}:${t.tmdbId}`)?.poster ?? null,
    group: t.kind === 'tv' ? `Shows you’ve watched on ${server}` : `Movies you’ve watched on ${server}`,
    detail: t.last ? `Watched ${new Date(t.last).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}` : 'Watched',
    suggested: false,
    sortValue: t.last,
  }))
  return { candidates }
}

async function plexCandidates(userId: string) {
  const integ = await loadIntegration(userId)
  if (!integ.plexToken) return { candidates: [], note: 'not_linked' as const }
  return { candidates: await watchedCandidates([...(await plexWatched(userId, integ.plexToken)).values()], 'Plex') }
}

async function jellyfinCandidates(userId: string) {
  const data = await readIntegration(userId, 'jellyfin_url, jellyfin_token, jellyfin_user_id, jellyfin_product')
  if (!data?.jellyfin_url || !data.jellyfin_token || !data.jellyfin_user_id) return { candidates: [], note: 'not_linked' as const }
  let history
  try {
    history = await watchedHistory(
      { url: data.jellyfin_url, token: data.jellyfin_token, deviceId: `on-deck-${userId}`, product: data.jellyfin_product },
      data.jellyfin_user_id,
    )
  } catch (e) {
    if (e instanceof JellyfinError) throw new HttpError(e.status, e.code)
    throw e
  }
  // Jellyfin's community rating usually comes from TMDB anyway, so movies are ranked by TMDB's score, as Plex
  // titles without an IMDb rating are.
  const items: PlexRaw[] = [...history.values()].map((t) => ({
    mediaType: t.kind,
    tmdbId: t.tmdbId,
    title: t.title,
    year: t.year,
    last: t.last,
    watched: t.watched,
    total: t.total,
    imdbRating: null,
  }))
  return { candidates: await watchedCandidates(items, productName(data.jellyfin_product)) }
}

/** Picker candidates for watched movies / shows (Plex or Jellyfin), with the Suggested ones marked. */
async function watchedCandidates(items: PlexRaw[], serverName: string): Promise<Candidate[]> {
  // Posters (and a fallback score) from TMDB.
  const basics = await basicsFor(items)

  const now = Date.now()
  const recent = (r: PlexRaw) => r.last && now - r.last < TWO_YEARS_MS
  const ratingOf = (r: PlexRaw) => r.imdbRating ?? basics.get(`${r.mediaType}:${r.tmdbId}`)?.score ?? 0
  const suggestedTv = new Set(
    items
      .filter((r) => r.mediaType === 'tv' && recent(r))
      .sort((a, b) => b.watched - a.watched)
      .slice(0, SUGGEST)
      .map((r) => r.tmdbId),
  )
  const suggestedMovies = new Set(
    items
      .filter((r) => r.mediaType === 'movie' && recent(r))
      .sort((a, b) => ratingOf(b) - ratingOf(a))
      .slice(0, SUGGEST)
      .map((r) => r.tmdbId),
  )

  return items.map((r) => ({
    key: `${r.mediaType}:tmdb:${r.tmdbId}`,
    source: 'tmdb',
    sourceId: String(r.tmdbId),
    mediaType: r.mediaType,
    title: r.title,
    year: r.year,
    poster: basics.get(`${r.mediaType}:${r.tmdbId}`)?.poster ?? null,
    group: r.mediaType === 'tv' ? `Shows you’ve watched on ${serverName}` : `Movies you’ve watched on ${serverName}`,
    detail:
      r.mediaType === 'tv'
        ? `${r.watched}${r.total ? ` of ${r.total}` : ''} episodes${r.last ? ` · last ${monthYear(r.last)}` : ''}`
        : `${r.last ? `Watched ${monthYear(r.last)}` : 'Watched'}${ratingOf(r) ? ` · ★ ${ratingOf(r).toFixed(1)}` : ''}`,
    suggested: r.mediaType === 'tv' ? suggestedTv.has(r.tmdbId) : suggestedMovies.has(r.tmdbId),
    sortValue: r.last,
  }))
}

serve(async (req) => {
  if (req.method !== 'POST') throw new HttpError(405, 'method_not_allowed')
  const user = await requireUser(req)
  const body = (await req.json().catch(() => null)) as Json | null
  if (body?.action === 'steam') {
    const { data: profile } = await admin().from('profiles').select('steam_id').eq('user_id', user.id).maybeSingle()
    if (!profile?.steam_id) return json({ candidates: [], note: 'not_linked' })
    return json(await steamCandidates(profile.steam_id))
  }
  if (body?.action === 'gog') {
    const { data: profile } = await admin().from('profiles').select('gog_username').eq('user_id', user.id).maybeSingle()
    if (!profile?.gog_username) return json({ candidates: [], note: 'not_linked' })
    return json(await gogCandidates(profile.gog_username))
  }
  if (body?.action === 'gog_new') return json(await gogNew(user.id))
  if (body?.action === 'gog_seen') {
    const ids = Array.isArray(body.ids)
      ? body.ids
          .map(String)
          .filter((a: string) => /^\d+$/.test(a))
          .slice(0, 500)
      : []
    if (ids.length) await markGogSeen(user.id, ids)
    return json({ ok: true })
  }
  if (body?.action === 'plex') return json(await plexCandidates(user.id))
  if (body?.action === 'jellyfin') return json(await jellyfinCandidates(user.id))
  if (body?.action === 'plex_recent') return json(await plexRecent(user.id))
  if (body?.action === 'jellyfin_recent') return json(await jellyfinRecent(user.id))
  if (body?.action === 'steam_new') return json(await steamNew(user.id))
  if (body?.action === 'steam_seen') {
    const appids = Array.isArray(body.appids)
      ? body.appids
          .map(String)
          .filter((a: string) => /^\d+$/.test(a))
          .slice(0, 500)
      : []
    if (appids.length) await markSteamSeen(user.id, appids)
    return json({ ok: true })
  }
  throw new HttpError(400, 'unknown_action')
})
