// Reads the user's own Plex watch history for one TV show or movie.
//   POST { action: 'sync', tmdbId, title, mediaType: 'tv', server? }
//     → { found, server, serverId, servers, lastWatched: { season, episode } | null, watchedCount, plexEpisodes, have }
//       have: the episode numbers on the server, per season ({ "1": [1, 2, 3], ... }); seen: the ones watched
//   POST { action: 'sync', tmdbId, title, mediaType: 'movie', server? }
//     → { found, server, serverId, servers, movie: { state: 'watched' | 'in_progress' | 'unwatched', percent } }
// Finds the show on the Plex servers the user can access (their own or shared with them): searches by title,
// then confirms the match by the TMDB id Plex stores on the show (so remakes / same-name shows don't mix up),
// then reads which episodes *this user* has watched (Plex keeps watch state per user). With more than one server
// that has it, `server` (a Plex machine id, the title's "Track from" choice) picks which; otherwise your own
// servers come first. `servers` lists every one that has it.
// An outage (no server answers, or the episode list can't be read) is a 502 plex_unreachable, never an empty answer:
// callers keep what they have saved.
// Caller must be signed in. The Plex token never leaves the server.
// Side effect: when Plex has a later "last watched" time than the library entry's last_activity_at, it's saved,
// so Home's Continue reflects when you actually watched (not when the sync ran).
import { HttpError, json, requireUser, serve } from '../_shared/http.ts'
import { saveActivity, stampSynced } from '../_shared/activity.ts'
import { loadIntegration } from '../_shared/plex.ts'
import { plexGet, rememberUri, servers, urisOf, type Server } from '../_shared/plexServers.ts'

// deno-lint-ignore no-explicit-any
type Json = any

/** Episode numbers per season, from [season, episode] pairs: { "1": [1, 2, 3] }. */
function haveOf(pairs: number[][]): Record<string, number[]> {
  const out: Record<string, number[]> = {}
  for (const [s, e] of pairs) if (s > 0 && e > 0) (out[s] ??= []).push(e)
  for (const k in out) out[k] = [...new Set(out[k])].sort((a, b) => a - b)
  return out
}

/** Does this Plex item carry the given TMDB id? (needs includeGuids=1) */
const hasTmdb = (item: Json, tmdbId: number) => ((item?.Guid ?? []) as { id: string }[]).some((g) => g.id === `tmdb://${tmdbId}`)

/**
 * Finds the show/movie on one server connection. Returns undefined if the connection failed (try another),
 * null if the server is reachable but doesn't have it.
 */
async function findItem(
  uri: string,
  token: string,
  title: string,
  tmdbId: number,
  kind: 'show' | 'movie',
): Promise<Json | null | undefined> {
  const q = encodeURIComponent(title)
  const hubs = await plexGet(uri, `/hubs/search?query=${q}&limit=10&includeGuids=1`, token)
  if (hubs === null) return undefined
  const shows = ((hubs?.MediaContainer?.Hub ?? []) as Json[]).filter((h) => h.type === kind).flatMap((h) => (h.Metadata ?? []) as Json[])
  const direct = shows.find((show) => hasTmdb(show, tmdbId))
  if (direct) return direct
  // Search results don't always carry guids: fetch the rest at the same time to check (first match wins).
  const checked = await Promise.all(
    shows.map((show) =>
      plexGet(uri, `/library/metadata/${show.ratingKey}?includeGuids=1`, token).then((full) =>
        hasTmdb(full?.MediaContainer?.Metadata?.[0], tmdbId),
      ),
    ),
  )
  return shows[checked.indexOf(true)] ?? null
}

/** Writes that don't change the answer (activity time, last-synced stamp) finish after the reply is sent. */
// deno-lint-ignore no-explicit-any
const runtime = (globalThis as any).EdgeRuntime
const later = (p: Promise<unknown>) => void (runtime?.waitUntil ? runtime.waitUntil(p) : p)

serve(async (req) => {
  if (req.method !== 'POST') throw new HttpError(405, 'method_not_allowed')
  const t0 = Date.now()
  const marks: Record<string, number> = {}
  const mark = (name: string) => void (marks[name] = Date.now() - t0)
  const user = await requireUser(req)
  mark('auth')
  const body = (await req.json().catch(() => null)) as Json
  if (body?.action !== 'sync') throw new HttpError(400, 'unknown_action')
  const tmdbId = Number(body.tmdbId)
  if (!Number.isInteger(tmdbId) || tmdbId <= 0) throw new HttpError(400, 'bad_tmdb_id')
  const title = typeof body.title === 'string' ? body.title.trim().slice(0, 200) : ''
  if (!title) throw new HttpError(400, 'missing_title')
  const isMovie = body.mediaType === 'movie'

  const integ = await loadIntegration(user.id)
  mark('token')
  if (!integ.plexToken) return json({ configured: false })

  const list = await servers(`on-deck-${user.id}`, integ.plexToken)
  mark('servers')
  if (list.length === 0) return json({ configured: true, found: false, reason: 'no_reachable_server' })

  // Every server that has it (your own first), so the title page can offer a choice when there's more than one.
  // Servers are searched at the same time; on each, the connection that answered last time is tried first.
  const found = await Promise.all(
    list.map(async (server) => {
      for (const uri of urisOf(server)) {
        const show = await findItem(uri, server.token, title, tmdbId, isMovie ? 'movie' : 'show')
        if (show === undefined) continue // connection failed → try the next connection
        rememberUri(server, uri)
        return { server, uri, show } // reachable: this server has it (show) or doesn't (null)
      }
      return null
    }),
  )
  mark('search')
  // No server answered at all: that's an outage, not "not on Plex" (an empty answer would read as "nothing watched").
  if (!found.some(Boolean)) throw new HttpError(502, 'plex_unreachable')
  const hits = found.filter((f): f is { server: Server; uri: string; show: Json } => !!f?.show)
  if (found.some(Boolean)) later(stampSynced(user.id, 'plex'))
  // How long each step took (ms from the start), when asked for: for checking speed.
  const timing = body.timing === true ? { timing: marks } : {}
  // The one picked for this title (body.server, a machine id), else the first: yours before shared ones.
  const hit = hits.find((h) => h.server.id === body.server) ?? hits[0]
  const on = hits.map((h) => ({ id: h.server.id, name: h.server.name }))
  if (hit) {
    const { server, uri, show } = hit
    // Latest time this user watched any of it (Plex keeps lastViewedAt per user, partial plays included).
    const noteActivity = (items: Json[]) => {
      const latest = Math.max(0, ...items.map((e) => Number(e.lastViewedAt ?? 0)))
      if (latest > 0) later(saveActivity(user.id, tmdbId, isMovie ? 'movie' : 'tv', new Date(latest * 1000).toISOString()))
    }

    if (isMovie) {
      // Fresh read: this user's view count / resume point (search results can be stale or partial).
      const full = await plexGet(uri, `/library/metadata/${show.ratingKey}`, server.token)
      // The search hit can be stale or partial, so a failed fresh read is an outage, not a reason to guess.
      if (!full) throw new HttpError(502, 'plex_unreachable')
      const m = full?.MediaContainer?.Metadata?.[0] ?? show
      const offset = Number(m.viewOffset ?? 0)
      const duration = Number(m.duration ?? 0)
      const watched = Number(m.viewCount ?? 0) > 0
      const state = watched ? 'watched' : offset > 0 ? 'in_progress' : 'unwatched'
      const percent = watched ? 100 : duration > 0 ? Math.min(99, Math.round((offset / duration) * 100)) : 0
      noteActivity([m])
      mark('details')
      return json({
        configured: true,
        found: true,
        server: server.name,
        serverId: server.id,
        servers: on,
        movie: { state, percent },
        ...timing,
      })
    }

    const leaves = await plexGet(uri, `/library/metadata/${show.ratingKey}/allLeaves`, server.token)
    // The episode list didn't come back: say so, rather than answer "nothing watched" from an empty list.
    if (!leaves) throw new HttpError(502, 'plex_unreachable')
    const episodes = ((leaves?.MediaContainer?.Metadata ?? []) as Json[]).filter((e) => (e.parentIndex ?? 0) > 0)
    const watched = episodes.filter((e) => (e.viewCount ?? 0) > 0)
    noteActivity(episodes)
    mark('details')
    const last = watched.reduce<Json | null>(
      (best, e) => (!best || e.parentIndex > best.parentIndex || (e.parentIndex === best.parentIndex && e.index > best.index) ? e : best),
      null,
    )
    return json({
      configured: true,
      found: true,
      server: server.name,
      serverId: server.id,
      servers: on,
      lastWatched: last ? { season: last.parentIndex, episode: last.index } : null,
      watchedCount: watched.length,
      plexEpisodes: episodes.length,
      have: haveOf(episodes.map((e) => [Number(e.parentIndex), Number(e.index)])),
      seen: haveOf(watched.map((e) => [Number(e.parentIndex), Number(e.index)])),
      ...timing,
    })
  }
  return json({ configured: true, found: false, reason: 'not_on_plex', ...timing })
})
