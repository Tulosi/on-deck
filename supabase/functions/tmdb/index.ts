// Movies + TV via TMDB.
//   POST { action: 'search', query, type? }     → up to 12 matches (nothing is stored); type 'movie' | 'tv'
//                                                  searches only that type, otherwise both
//   POST { action: 'add', tmdbId, mediaType }   → fetch full details (+ review scores via MDBList/OMDb),
//                                                 upsert into `titles`, return the row. Also used to refresh
//                                                 a title that's already cached.
//   POST { action: 'providers', tmdbId, mediaType, country } → where to stream (subscription / free) there
//   POST { action: 'provider-list', country }                 → all streaming services in that country
//   POST { action: 'extras', tmdbId, mediaType }              → trailers (YouTube) and recommendations: { videos, similar }
//                                                               (nothing is stored; the app caches it for a day)
//   POST { action: 'match', items: [{ key, title, year?, imdbId?, kind? }] } → for imports from other trackers (up to
//                                                               25): each item's likely TMDB titles, best first, and
//                                                               whether the first is a sure match (nothing is stored)
//   POST { action: 'season', tmdbId, season }                 → that season's episodes: [{ n, name, air_date, overview }]
//                                                               (nothing is stored)
//   POST { action: 'popular', type }                          → this week's trending movies or shows (12), for the setup
//                                                               guide and the empty Home; kept for a day
// The caller then creates their own user_items row (RLS-protected) pointing at that title.
// Requires secret: TMDB_READ_TOKEN. Caller must be signed in.
import { admin, HttpError, json, requireUser, serve } from '../_shared/http.ts'
import { cachedScores, fetchScores, scoresAreFresh } from '../_shared/scores.ts'
import { toProviders, watchProviders } from '../_shared/providers.ts'
import { key } from '../_shared/keys.ts'

const API = 'https://api.themoviedb.org/3'
const IMG = 'https://image.tmdb.org/t/p'

type MediaType = 'movie' | 'tv'
// deno-lint-ignore no-explicit-any
type Json = Record<string, any>

async function tmdb(path: string, params: Record<string, string> = {}): Promise<Json> {
  const url = new URL(API + path)
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v)
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${await key('TMDB_READ_TOKEN')}`, accept: 'application/json' },
  })
  if (res.status === 404) throw new HttpError(404, 'tmdb_not_found')
  if (!res.ok) throw new HttpError(502, `tmdb_error_${res.status}`)
  return res.json()
}

const img = (path: string | null | undefined, size: string) => (path ? `${IMG}/${size}${path}` : null)
const yearOf = (date: string | null | undefined) => (date ? Number(date.slice(0, 4)) || null : null)
const dateOrNull = (date: string | null | undefined) => (date ? date : null)

/** Results to return (12 by default; the full search page asks for up to 40). */
const limitOf = (v: unknown) => Math.min(40, Math.max(1, Number.isInteger(v) ? (v as number) : 12))

async function search(query: string, type: MediaType | null, limit = 12) {
  const q = query.trim()
  if (q.length < 2) return json({ results: [] })
  const params = { query: q, include_adult: 'false', language: 'en-US' }
  const path = type ? `/search/${type}` : '/search/multi'
  // TMDB pages hold 20; fetch a second page when more are wanted.
  const pages = await Promise.all(
    (limit > 20 ? ['1', '2'] : ['1']).map((page) => tmdb(path, { ...params, page }).catch(() => ({ results: [] }))),
  )
  const results = (pages.flatMap((p) => p.results ?? []) as Json[])
    .map((r) => (type ? { ...r, media_type: type } : r))
    .filter((r) => r.media_type === 'movie' || r.media_type === 'tv')
    .slice(0, limit)
    .map((r) => {
      const date = r.release_date || r.first_air_date
      return {
        tmdbId: r.id as number,
        mediaType: r.media_type as MediaType,
        title: (r.title ?? r.name) as string,
        year: yearOf(date),
        posterUrl: img(r.poster_path, 'w185'),
        overview: r.overview as string,
        rating: typeof r.vote_average === 'number' && r.vote_count > 0 ? r.vote_average : null,
      }
    })
  return json({ results })
}

/**
 * The top 4 billed actors: name, character, headshot and IMDb id (looked up per person; null when TMDB has none,
 * and the app then links to their TMDB page).
 */
async function topCast(d: Json, mediaType: MediaType): Promise<Json[]> {
  const raw = ((mediaType === 'movie' ? d.credits?.cast : d.aggregate_credits?.cast) ?? []) as Json[]
  const top = [...raw].sort((a, b) => (a.order ?? 999) - (b.order ?? 999)).slice(0, 4)
  return await Promise.all(
    top.map(async (p) => {
      const ext = await tmdb(`/person/${p.id}/external_ids`).catch(() => null)
      const character = mediaType === 'movie' ? (p.character ?? null) : (((p.roles ?? []) as Json[])[0]?.character ?? null)
      return {
        tmdb_id: p.id as number,
        name: p.name as string,
        character: character || null,
        photo: img(p.profile_path, 'w185'),
        imdb_id: (ext?.imdb_id as string | undefined) || null,
      }
    }),
  )
}

async function add(tmdbId: number, mediaType: MediaType) {
  const d = await tmdb(`/${mediaType}/${tmdbId}`, {
    language: 'en-US',
    // Cast: movies have `credits`; shows use `aggregate_credits` (the whole run, so long series list their stars).
    append_to_response: mediaType === 'movie' ? 'external_ids,release_dates,credits' : 'external_ids,aggregate_credits',
  })

  const releaseDate = dateOrNull(mediaType === 'movie' ? d.release_date : d.first_air_date)
  const metadata: Json = {
    cast: await topCast(d, mediaType),
    cast_v: 2, // 2 = top 4 (titles stored with v1's top 3 refresh once)
    overview: d.overview || null,
    tagline: d.tagline || null,
    status: d.status ?? null,
    original_language: d.original_language ?? null,
  }
  if (mediaType === 'movie') {
    metadata.runtime = d.runtime ?? null
  } else {
    metadata.number_of_seasons = d.number_of_seasons ?? null
    metadata.number_of_episodes = d.number_of_episodes ?? null
    metadata.next_episode_to_air = d.next_episode_to_air ?? null
    metadata.last_episode_to_air = d.last_episode_to_air
      ? {
          air_date: d.last_episode_to_air.air_date ?? null,
          season_number: d.last_episode_to_air.season_number ?? null,
          episode_number: d.last_episode_to_air.episode_number ?? null,
        }
      : null
    metadata.last_air_date = d.last_air_date ?? null
    metadata.networks = (d.networks ?? []).map((n: Json) => n.name)
    metadata.created_by = (d.created_by ?? []).map((c: Json) => c.name)
    metadata.seasons = (d.seasons ?? []).map((s: Json) => ({
      season_number: s.season_number,
      name: s.name,
      air_date: s.air_date,
      episode_count: s.episode_count,
    }))

    // The airing season's per-episode air dates. The show summary only names the "next" and "last" episodes,
    // and on a release day both lag (a whole season dropped at once still reads "next: E1"), so the app counts
    // what's out from these dates instead. Fetched while a season is airing or ended in the last 30 days.
    metadata.airing_v = 1
    metadata.airing_season = null
    const airing = d.next_episode_to_air?.season_number ?? d.last_episode_to_air?.season_number
    const recent = d.last_air_date && Date.now() - Date.parse(d.last_air_date) < 30 * 86_400_000
    if (airing != null && airing > 0 && (d.next_episode_to_air || recent)) {
      try {
        const season = await tmdb(`/tv/${tmdbId}/season/${airing}`, { language: 'en-US' })
        metadata.airing_season = {
          season_number: airing,
          air_dates: (season.episodes ?? []).map((e: Json) => dateOrNull(e.air_date)),
        }
      } catch {
        // Optional: without it the app falls back to the next/last episode.
      }
    }
  }

  // Review scores: reuse cached ones if recent, otherwise ask MDBList (OMDb as fallback).
  const imdbId = d.external_ids?.imdb_id ?? d.imdb_id ?? null
  const { data: existing } = await admin()
    .from('titles')
    .select('ratings')
    .eq('media_type', mediaType)
    .eq('source', 'tmdb')
    .eq('source_id', String(d.id))
    .maybeSingle()
  const scores = scoresAreFresh(existing?.ratings)
    ? cachedScores(existing!.ratings)
    : { ...(existing?.ratings ? cachedScores(existing.ratings) : {}), ...(await fetchScores(d.id, mediaType, imdbId)) }

  const row = {
    media_type: mediaType,
    source: 'tmdb',
    source_id: String(d.id),
    title: (mediaType === 'movie' ? d.title : d.name) as string,
    year: yearOf(releaseDate),
    cover_url: img(d.poster_path, 'w500'),
    backdrop_url: img(d.backdrop_path, 'w1280'),
    genres: (d.genres ?? []).map((g: Json) => g.name as string),
    external_ids: {
      tmdb_id: d.id,
      imdb_id: imdbId,
      tvdb_id: d.external_ids?.tvdb_id ?? null,
    },
    ratings: {
      ...(d.vote_count > 0 ? { tmdb: d.vote_average, tmdb_votes: d.vote_count } : {}),
      ...scores,
    },
    metadata,
    release_date: releaseDate,
    // Movies: per-country release dates by type (1 premiere, 2 limited, 3 theatrical, 4 digital, 5 physical, 6 TV),
    // for the planned theatrical-or-digital choice. Its own column, so the app's library read can leave it out.
    ...(mediaType === 'movie' ? { release_dates: d.release_dates?.results ?? [] } : {}),
    refreshed_at: new Date().toISOString(),
  }

  const { data, error } = await admin().from('titles').upsert(row, { onConflict: 'media_type,source,source_id' }).select().single()
  if (error) {
    console.error(error)
    throw new HttpError(500, 'title_save_failed')
  }
  return json({ title: data })
}

// ─── Trailers and "More like this" ─────────────────────────────────────────

/** YouTube trailers and teasers (official first, then newest) and TMDB's recommendations, for the title page. */
async function extras(tmdbId: number, mediaType: MediaType) {
  const d = await tmdb(`/${mediaType}/${tmdbId}`, {
    language: 'en-US',
    append_to_response: 'videos,recommendations',
    include_video_language: 'en,null',
  })
  const rank = (v: Json) => (v.type === 'Trailer' ? 0 : 1) + (v.official ? 0 : 2)
  const videos = ((d.videos?.results ?? []) as Json[])
    .filter((v) => v.site === 'YouTube' && (v.type === 'Trailer' || v.type === 'Teaser') && typeof v.key === 'string')
    .sort((a, b) => rank(a) - rank(b) || String(b.published_at ?? '').localeCompare(String(a.published_at ?? '')))
    .slice(0, 6)
    .map((v) => ({ key: v.key as string, name: (v.name as string) || (v.type as string) }))
  const similar = ((d.recommendations?.results ?? []) as Json[])
    .filter((r) => r.poster_path && (r.media_type ?? mediaType) !== 'person')
    .slice(0, 12)
    .map((r) => {
      const type = (r.media_type === 'movie' || r.media_type === 'tv' ? r.media_type : mediaType) as MediaType
      return {
        mediaType: type,
        source: 'tmdb',
        sourceId: String(r.id),
        title: (r.title ?? r.name) as string,
        year: yearOf(r.release_date || r.first_air_date),
        posterUrl: img(r.poster_path, 'w342'),
      }
    })
  return json({ videos, similar })
}

// ─── Popular this week (the setup guide and the empty Home) ────────────────

const DAY = 86_400_000
/** TMDB's weekly trending list, per type, kept for a day in this instance (the app also keeps it for a day). */
const popularCache = new Map<MediaType, { at: number; results: Json[] }>()

async function popular(type: MediaType) {
  const hit = popularCache.get(type)
  if (hit && Date.now() - hit.at < DAY) return json({ results: hit.results })
  const d = await tmdb(`/trending/${type}/week`, { language: 'en-US' })
  const results = ((d.results ?? []) as Json[])
    .filter((r) => r.poster_path && !r.adult)
    .slice(0, 12)
    .map((r) => ({
      mediaType: type,
      source: 'tmdb',
      sourceId: String(r.id),
      title: (r.title ?? r.name) as string,
      year: yearOf(r.release_date || r.first_air_date),
      posterUrl: img(r.poster_path, 'w342'),
    }))
  popularCache.set(type, { at: Date.now(), results })
  return json({ results })
}

// ─── Matching imports (Letterboxd, IMDb) ───────────────────────────────────

const norm = (s: unknown) =>
  String(s ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()

interface MatchItem {
  key: string
  title: string
  year?: number | null
  imdbId?: string | null
  /** What the tracker says it is; 'any' searches both. */
  kind?: 'movie' | 'tv' | 'any'
}

const candidate = (r: Json, mediaType: MediaType) => ({
  sourceId: String(r.id),
  mediaType,
  title: (r.title ?? r.name) as string,
  year: yearOf(r.release_date || r.first_air_date),
  posterUrl: img(r.poster_path, 'w185'),
})

/** One item: an IMDb id is a sure match; otherwise a search by title (and year), sure only with one exact hit. */
async function matchOne(m: MatchItem) {
  if (m.imdbId && /^tt\d+$/.test(m.imdbId)) {
    const f = await tmdb(`/find/${m.imdbId}`, { external_source: 'imdb_id', language: 'en-US' })
    const movie = (f?.movie_results ?? [])[0]
    const tv = (f?.tv_results ?? [])[0]
    const hit = m.kind === 'tv' ? (tv ?? movie) : (movie ?? tv)
    if (hit) return { key: m.key, sure: true, candidates: [candidate(hit, hit === movie ? 'movie' : 'tv')] }
  }
  const kinds: MediaType[] = m.kind === 'tv' ? ['tv'] : m.kind === 'movie' ? ['movie'] : ['movie', 'tv']
  const found: ReturnType<typeof candidate>[] = []
  for (const k of kinds) {
    const yearParam: Record<string, string> = m.year
      ? k === 'movie'
        ? { year: String(m.year) }
        : { first_air_date_year: String(m.year) }
      : {}
    let res = await tmdb(`/search/${k}`, { query: m.title, include_adult: 'false', language: 'en-US', ...yearParam })
    // Years differ between sites by one now and then: try without it.
    if (m.year && !(res?.results ?? []).length)
      res = await tmdb(`/search/${k}`, { query: m.title, include_adult: 'false', language: 'en-US' })
    found.push(...((res?.results ?? []) as Json[]).slice(0, 4).map((r) => candidate(r, k)))
  }
  const exact = found.filter((c) => norm(c.title) === norm(m.title) && (!m.year || !c.year || Math.abs(c.year - m.year) <= 1))
  const sameYear = exact.filter((c) => c.year === m.year)
  const sure = sameYear.length === 1 || (exact.length === 1 && !!m.year)
  const best = sure ? (sameYear[0] ?? exact[0]) : null
  const rest = found.filter((c) => c !== best)
  return { key: m.key, sure, candidates: (best ? [best, ...rest] : [...exact, ...rest.filter((c) => !exact.includes(c))]).slice(0, 4) }
}

async function match(items: MatchItem[]) {
  const out = []
  // A few at a time: TMDB allows about 40 requests a second.
  // A failed lookup (TMDB busy, a timeout) comes back marked `retry` for the app to send again: never as "not found".
  const one = (m: MatchItem) => matchOne(m).catch(() => ({ key: m.key, retry: true }))
  for (let i = 0; i < items.length; i += 5) out.push(...(await Promise.all(items.slice(i, i + 5).map(one))))
  return json({ results: out })
}

// ─── Where to watch (TMDB watch providers, data by JustWatch) ──────────────

/**
 * Streaming (subscription) and free/ad-supported options for one country (shared logic in
 * _shared/providers.ts). Live lookup; the app caches it for an hour, and the `availability` function
 * stores the result per user. TMDB's terms require crediting JustWatch where it's shown.
 */
async function providers(tmdbId: number, mediaType: MediaType, country: string) {
  return json(await watchProviders(tmdbId, mediaType, country))
}

/** Every streaming service available in a country (movies + TV), for the Settings opt-in list. */
async function providerList(country: string) {
  const [movies, tv] = await Promise.all([
    tmdb('/watch/providers/movie', { watch_region: country, language: 'en-US' }),
    tmdb('/watch/providers/tv', { watch_region: country, language: 'en-US' }),
  ])
  const all = [...(movies.results ?? []), ...(tv.results ?? [])].map((p: Json) => ({
    ...p,
    display_priority: p.display_priorities?.[country] ?? p.display_priority ?? 99,
  }))
  return json({ country, services: toProviders(all).map(({ name, logoUrl }) => ({ name, logoUrl })) })
}

serve(async (req) => {
  if (req.method !== 'POST') throw new HttpError(405, 'method_not_allowed')
  await requireUser(req)

  const body = (await req.json().catch(() => null)) as Json | null
  if (body?.action === 'search' && typeof body.query === 'string')
    return search(body.query, body.type === 'movie' || body.type === 'tv' ? body.type : null, limitOf(body.limit))
  if (body?.action === 'match' && Array.isArray(body.items)) {
    const items = (body.items as Json[])
      .slice(0, 25)
      .filter((m) => typeof m?.key === 'string' && typeof m.title === 'string' && m.title.trim())
      .map((m) => ({
        key: m.key as string,
        title: (m.title as string).trim().slice(0, 200),
        year: Number.isInteger(m.year) ? (m.year as number) : null,
        imdbId: typeof m.imdbId === 'string' ? m.imdbId : null,
        kind: m.kind === 'movie' || m.kind === 'tv' ? m.kind : 'any',
      })) as MatchItem[]
    return match(items)
  }
  if (body?.action === 'popular') {
    if (body.type !== 'movie' && body.type !== 'tv') throw new HttpError(400, 'bad_media_type')
    return popular(body.type)
  }
  if (body?.action === 'provider-list') {
    const country = typeof body.country === 'string' && /^[A-Z]{2}$/.test(body.country) ? body.country : 'US'
    return providerList(country)
  }
  if (body?.action === 'season') {
    const id = Number(body.tmdbId)
    const season = Number(body.season)
    if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'bad_tmdb_id')
    if (!Number.isInteger(season) || season < 0 || season > 500) throw new HttpError(400, 'bad_season')
    const s = await tmdb(`/tv/${id}/season/${season}`, { language: 'en-US' })
    const episodes = ((s.episodes ?? []) as Json[]).map((e) => ({
      n: Number(e.episode_number),
      name: typeof e.name === 'string' ? e.name : null,
      air_date: typeof e.air_date === 'string' && e.air_date ? e.air_date : null,
      overview: typeof e.overview === 'string' && e.overview.trim() ? e.overview.trim() : null,
    }))
    return json({ episodes })
  }
  if (body?.action === 'add' || body?.action === 'providers' || body?.action === 'extras') {
    const id = Number(body.tmdbId)
    if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'bad_tmdb_id')
    if (body.mediaType !== 'movie' && body.mediaType !== 'tv') throw new HttpError(400, 'bad_media_type')
    if (body.action === 'add') return add(id, body.mediaType)
    if (body.action === 'extras') return extras(id, body.mediaType)
    const country = typeof body.country === 'string' && /^[A-Z]{2}$/.test(body.country) ? body.country : 'US'
    return providers(id, body.mediaType, country)
  }
  throw new HttpError(400, 'unknown_action')
})
