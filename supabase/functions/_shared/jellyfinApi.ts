// Talking to a Jellyfin or Emby server (Jellyfin began as a fork of Emby, so the API is shared): the auth
// header, sign-in (Quick Connect on Jellyfin, username and password on Emby), and finding a movie / show by its
// TMDB id with this user's watch state. Plain fetch, no other imports, so it also runs under Node for local tests
// (scripts/jellyfin-check.ts) against a server on the home network.

// deno-lint-ignore no-explicit-any
type Json = any

export interface JfServer {
  /** Base URL, no trailing slash (e.g. https://jellyfin.example.com). */
  url: string
  /** Stable per On Deck user, so Jellyfin lists one "On Deck" device per person. */
  deviceId: string
  token?: string
  /** Which server it is; the few calls that differ check this. Default jellyfin. */
  product?: Product
}

export type Product = 'jellyfin' | 'emby'

/** Error codes the app turns into plain messages (src/lib/integrations.ts friendlyError). */
export class JellyfinError extends Error {
  code: string
  status: number
  constructor(code: string, status = 502) {
    super(code)
    this.code = code
    this.status = status
  }
}

const CLIENT = 'On Deck'

export function authHeader(s: JfServer): string {
  const q = (v: string) => `"${v.replace(/"/g, '')}"`
  return `MediaBrowser Client=${q(CLIENT)}, Device=${q(CLIENT)}, DeviceId=${q(s.deviceId)}, Version="1.0"${
    s.token ? `, Token=${q(s.token)}` : ''
  }`
}

async function call(s: JfServer, path: string, init: RequestInit = {}, timeoutMs = 8000): Promise<Response> {
  try {
    return await fetch(s.url + path, {
      ...init,
      headers: {
        Accept: 'application/json',
        Authorization: authHeader(s),
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      },
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch {
    throw new JellyfinError('jellyfin_unreachable')
  }
}

async function getJson(s: JfServer, path: string, init?: RequestInit, timeoutMs?: number): Promise<Json> {
  const res = await call(s, path, init, timeoutMs)
  if (res.status === 401 || res.status === 403) throw new JellyfinError('jellyfin_token_invalid', 401)
  if (!res.ok) throw new JellyfinError('jellyfin_unreachable')
  return await res.json().catch(() => {
    throw new JellyfinError('jellyfin_not_jellyfin')
  })
}

export interface PublicInfo {
  serverId: string
  serverName: string
  version: string
  product: Product
}

/**
 * The server's public info (no sign-in needed). Also confirms the URL really is Jellyfin or Emby, and says which:
 * Jellyfin names itself in ProductName ("Jellyfin Server"); Emby's public info has no ProductName.
 */
export async function publicInfo(s: JfServer): Promise<PublicInfo> {
  const res = await call(s, '/System/Info/Public')
  if (!res.ok) throw new JellyfinError(res.status === 404 ? 'jellyfin_not_jellyfin' : 'jellyfin_unreachable')
  const info = await res.json().catch(() => null)
  if (!info?.Id) throw new JellyfinError('jellyfin_not_jellyfin')
  const name = info.ProductName == null ? 'Emby' : String(info.ProductName)
  const product: Product | null = /jellyfin/i.test(name) ? 'jellyfin' : /emby/i.test(name) ? 'emby' : null
  if (!product) throw new JellyfinError('jellyfin_not_jellyfin')
  const fallback = product === 'emby' ? 'Emby' : 'Jellyfin'
  return { serverId: String(info.Id), serverName: String(info.ServerName ?? fallback), version: String(info.Version ?? ''), product }
}

// ─── Username and password (Emby, which has no Quick Connect) ─────────────────
// The password is sent once to the user's own server, which returns an access token; only the token is kept.

export async function passwordSignIn(
  s: JfServer,
  username: string,
  password: string,
): Promise<{ token: string; userId: string; username: string; serverId: string }> {
  const res = await call(s, '/Users/AuthenticateByName', { method: 'POST', body: JSON.stringify({ Username: username, Pw: password }) })
  if (res.status === 401 || res.status === 403) throw new JellyfinError('jellyfin_wrong_password', 400)
  if (!res.ok) throw new JellyfinError('jellyfin_unreachable')
  const r = await res.json().catch(() => null)
  if (!r?.AccessToken || !r?.User?.Id) throw new JellyfinError('jellyfin_sign_in_failed')
  return { token: r.AccessToken, userId: r.User.Id, username: r.User.Name ?? username, serverId: r.ServerId ?? '' }
}

// ─── Quick Connect ─────────────────────────────────────────────────────────
// The user approves a six-character code in Jellyfin (profile → Quick Connect), so no password reaches On Deck.

export async function quickConnectStart(s: JfServer): Promise<{ secret: string; code: string }> {
  const enabled = await call(s, '/QuickConnect/Enabled')
  if (enabled.ok && (await enabled.json().catch(() => true)) === false) throw new JellyfinError('jellyfin_quick_connect_off', 400)
  // 10.9+ uses POST; older servers GET.
  let res = await call(s, '/QuickConnect/Initiate', { method: 'POST' })
  if (res.status === 404 || res.status === 405) res = await call(s, '/QuickConnect/Initiate')
  if (res.status === 401) throw new JellyfinError('jellyfin_quick_connect_off', 400)
  if (!res.ok) throw new JellyfinError('jellyfin_unreachable')
  const r = await res.json()
  if (!r?.Secret || !r?.Code) throw new JellyfinError('jellyfin_not_jellyfin')
  return { secret: String(r.Secret), code: String(r.Code) }
}

/** True once the user approved the code; throws jellyfin_code_expired when the code is gone. */
export async function quickConnectApproved(s: JfServer, secret: string): Promise<boolean> {
  const res = await call(s, `/QuickConnect/Connect?secret=${encodeURIComponent(secret)}`)
  if (res.status === 404 || res.status === 400) throw new JellyfinError('jellyfin_code_expired', 410)
  if (!res.ok) throw new JellyfinError('jellyfin_unreachable')
  return (await res.json())?.Authenticated === true
}

export async function quickConnectSignIn(
  s: JfServer,
  secret: string,
): Promise<{ token: string; userId: string; username: string; serverId: string }> {
  const r = await getJson(s, '/Users/AuthenticateWithQuickConnect', { method: 'POST', body: JSON.stringify({ Secret: secret }) })
  if (!r?.AccessToken || !r?.User?.Id) throw new JellyfinError('jellyfin_sign_in_failed')
  return { token: r.AccessToken, userId: r.User.Id, username: r.User.Name ?? '', serverId: r.ServerId ?? '' }
}

/** Ends On Deck's session on the server (best effort; used when unlinking). */
export async function signOut(s: JfServer): Promise<void> {
  await call(s, '/Sessions/Logout', { method: 'POST' }).catch(() => undefined)
}

// ─── Library lookups ───────────────────────────────────────────────────────

export type Kind = 'movie' | 'tv'
const ITEM_TYPE: Record<Kind, string> = { movie: 'Movie', tv: 'Series' }

/** The TMDB id Jellyfin stores on an item (provider ids are keyed "Tmdb", but casing varies by plugin). */
export function tmdbOf(item: Json): string | null {
  const ids = (item?.ProviderIds ?? {}) as Record<string, string>
  for (const [k, v] of Object.entries(ids)) if (k.toLowerCase() === 'tmdb' && v) return String(v)
  return null
}

const qs = (p: Record<string, string | number | boolean>) =>
  Object.entries(p)
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
    .join('&')

/**
 * Finds the movie / show by TMDB id: a title search first (fast), then the whole library of that type when
 * the search misses (titles can differ, e.g. "Shōgun" vs "Shogun"). Null when this user can't see it.
 */
export async function findByTmdb(s: JfServer, userId: string, kind: Kind, title: string, tmdbId: number): Promise<Json | null> {
  const base = { userId, recursive: true, includeItemTypes: ITEM_TYPE[kind], fields: 'ProviderIds', enableImages: false }
  const want = String(tmdbId)
  const search = await getJson(s, `/Items?${qs({ ...base, searchTerm: title, limit: 25 })}`)
  const hit = ((search?.Items ?? []) as Json[]).find((i) => tmdbOf(i) === want)
  if (hit) return hit
  const all = await getJson(s, `/Items?${qs({ ...base, hasTmdbId: true })}`, undefined, 15000)
  return ((all?.Items ?? []) as Json[]).find((i) => tmdbOf(i) === want) ?? null
}

/** Every movie and show this user can see, keyed "movie:<tmdb>" / "tv:<tmdb>" (for availability checks). */
export async function libraryIndex(s: JfServer, userId: string): Promise<Map<string, string>> {
  const r = await getJson(
    s,
    `/Items?${qs({ userId, recursive: true, includeItemTypes: 'Movie,Series', fields: 'ProviderIds', enableImages: false, enableUserData: false, hasTmdbId: true })}`,
    undefined,
    20000,
  )
  const map = new Map<string, string>()
  for (const i of (r?.Items ?? []) as Json[]) {
    const id = tmdbOf(i)
    if (id) map.set(`${i.Type === 'Series' ? 'tv' : 'movie'}:${id}`, String(i.Id))
  }
  return map
}

/** This user's watch state for one item, in the same shape plex-watch returns (plexApply.ts reads both). */
export async function watchState(s: JfServer, userId: string, kind: Kind, item: Json): Promise<Json> {
  if (kind === 'movie') {
    // Emby only has the per-user route; newer Jellyfin only has /Items/{id}?userId.
    const path = s.product === 'emby' ? `/Users/${userId}/Items/${item.Id}` : `/Items/${item.Id}?${qs({ userId })}`
    const fresh = await getJson(s, path).catch(() => item)
    const u = fresh?.UserData ?? {}
    const watched = u.Played === true
    const percent = watched ? 100 : Math.min(99, Math.round(Number(u.PlayedPercentage ?? 0)))
    const state = watched ? 'watched' : Number(u.PlaybackPositionTicks ?? 0) > 0 ? 'in_progress' : 'unwatched'
    return { movie: { state, percent }, lastPlayed: u.LastPlayedDate ?? null }
  }
  const r = await getJson(s, `/Shows/${item.Id}/Episodes?${qs({ userId, enableImages: false })}`, undefined, 15000)
  // Real episodes only: specials (season 0) and "missing" placeholders Jellyfin can list are left out.
  const episodes = ((r?.Items ?? []) as Json[]).filter((e) => (e.ParentIndexNumber ?? 0) > 0 && e.LocationType !== 'Virtual')
  const watched = episodes.filter((e) => e.UserData?.Played === true)
  let last: Json | null = null
  for (const e of watched) {
    const end = e.IndexNumberEnd ?? e.IndexNumber
    if (!last || e.ParentIndexNumber > last.season || (e.ParentIndexNumber === last.season && end > last.episode))
      last = { season: e.ParentIndexNumber, episode: end }
  }
  const lastPlayed = episodes
    .map((e) => e.UserData?.LastPlayedDate as string | undefined)
    .filter(Boolean)
    .sort()
    .pop()
  // The episode numbers on the server, per season (a double episode counts for both numbers).
  const numbers = (list: Json[]) => {
    const out: Record<string, number[]> = {}
    for (const e of list) {
      const from = Number(e.IndexNumber ?? 0)
      if (from <= 0) continue
      const to = Math.max(from, Number(e.IndexNumberEnd ?? from))
      for (let n = from; n <= to && n - from < 50; n++) (out[e.ParentIndexNumber] ??= []).push(n)
    }
    for (const k in out) out[k] = [...new Set(out[k])].sort((a, b) => a - b)
    return out
  }
  // Which episodes are on the server, and which of them are watched (a double episode counts for both numbers).
  return {
    lastWatched: last,
    watchedCount: watched.length,
    episodes: episodes.length,
    have: numbers(episodes),
    seen: numbers(watched),
    lastPlayed: lastPlayed ?? null,
  }
}

/** The item's page in the server's web app. */
export const itemUrl = (s: JfServer, itemId: string, serverId: string) =>
  s.product === 'emby'
    ? `${s.url}/web/index.html#!/item?id=${encodeURIComponent(itemId)}&serverId=${encodeURIComponent(serverId)}`
    : `${s.url}/web/#/details?id=${encodeURIComponent(itemId)}&serverId=${encodeURIComponent(serverId)}`

/** "Jellyfin" or "Emby", for text shown to the user. */
export const productName = (p: Product | null | undefined) => (p === 'emby' ? 'Emby' : 'Jellyfin')

export interface WatchedTitle {
  kind: Kind
  tmdbId: number
  title: string
  year: number | null
  /** Last played, ms (0 when Jellyfin has no date). */
  last: number
  /** Plays (movies) or episodes watched (shows). */
  watched: number
  /** Episodes in the show on the server (shows). */
  total: number
}

const ms = (d: unknown) => (d ? Date.parse(String(d)) || 0 : 0)

/** All pages of an /Items query (Jellyfin answers in pages of `pageSize`). */
async function allItems(s: JfServer, params: Record<string, string | number | boolean>, pageSize = 1000, maxPages = 20): Promise<Json[]> {
  const out: Json[] = []
  for (let page = 0; page < maxPages; page++) {
    const r = await getJson(s, `/Items?${qs({ ...params, startIndex: page * pageSize, limit: pageSize })}`, undefined, 20000)
    const rows = (r?.Items ?? []) as Json[]
    out.push(...rows)
    if (rows.length < pageSize) break
  }
  return out
}

/**
 * Movies and shows this user has watched (a show counts once any real episode is played), keyed
 * "movie:<tmdb>" / "tv:<tmdb>", for the import picker. Titles without a TMDB id are left out.
 */
export async function watchedHistory(s: JfServer, userId: string): Promise<Map<string, WatchedTitle>> {
  const base = { userId, recursive: true, enableImages: false }
  const [movies, episodes, shows] = await Promise.all([
    allItems(s, { ...base, includeItemTypes: 'Movie', isPlayed: true, fields: 'ProviderIds' }),
    allItems(s, { ...base, includeItemTypes: 'Episode', isPlayed: true }),
    allItems(s, { ...base, includeItemTypes: 'Series', fields: 'ProviderIds' }),
  ])
  const out = new Map<string, WatchedTitle>()
  const add = (key: string, t: WatchedTitle) => {
    const prev = out.get(key)
    if (!prev || t.last > prev.last) out.set(key, t)
  }
  for (const m of movies) {
    const id = Number(tmdbOf(m))
    if (!id) continue
    add(`movie:${id}`, {
      kind: 'movie',
      tmdbId: id,
      title: String(m.Name ?? ''),
      year: typeof m.ProductionYear === 'number' ? m.ProductionYear : null,
      last: ms(m.UserData?.LastPlayedDate),
      watched: Math.max(1, Number(m.UserData?.PlayCount ?? 1)),
      total: 0,
    })
  }
  // Watched episodes per show (specials left out, as in watchState).
  const perShow = new Map<string, { count: number; last: number }>()
  for (const e of episodes) {
    if (!e.SeriesId || (e.ParentIndexNumber ?? 0) <= 0) continue
    const p = perShow.get(e.SeriesId) ?? { count: 0, last: 0 }
    p.count++
    p.last = Math.max(p.last, ms(e.UserData?.LastPlayedDate))
    perShow.set(e.SeriesId, p)
  }
  for (const sh of shows) {
    const p = perShow.get(String(sh.Id))
    const id = Number(tmdbOf(sh))
    if (!p || !id) continue
    add(`tv:${id}`, {
      kind: 'tv',
      tmdbId: id,
      title: String(sh.Name ?? ''),
      year: typeof sh.ProductionYear === 'number' ? sh.ProductionYear : null,
      last: p.last,
      watched: p.count,
      total: p.count + Math.max(0, Number(sh.UserData?.UnplayedItemCount ?? 0)),
    })
  }
  return out
}

/**
 * The most recently played movies and shows (newest first), for Home's "Watched on Jellyfin" prompt. Lighter than
 * watchedHistory: the last `limit` played movies, and the last `episodes` played episodes (a wider window, since a
 * binge of one show would otherwise crowd out every other show watched lately), then the shows those belong to.
 */
export async function recentlyWatched(s: JfServer, userId: string, limit = 60, episodes = 200): Promise<WatchedTitle[]> {
  const base = { userId, recursive: true, enableImages: false, isPlayed: true, sortBy: 'DatePlayed', sortOrder: 'Descending' }
  const [movies, eps] = await Promise.all([
    getJson(s, `/Items?${qs({ ...base, limit, includeItemTypes: 'Movie', fields: 'ProviderIds' })}`, undefined, 20000),
    getJson(s, `/Items?${qs({ ...base, limit: episodes, includeItemTypes: 'Episode' })}`, undefined, 20000),
  ])
  const out: WatchedTitle[] = []
  for (const m of (movies?.Items ?? []) as Json[]) {
    const id = Number(tmdbOf(m))
    if (!id) continue
    out.push({
      kind: 'movie',
      tmdbId: id,
      title: String(m.Name ?? ''),
      year: typeof m.ProductionYear === 'number' ? m.ProductionYear : null,
      last: ms(m.UserData?.LastPlayedDate),
      watched: 1,
      total: 0,
    })
  }
  // Latest play per show (specials left out, as elsewhere).
  const perShow = new Map<string, number>()
  for (const e of (eps?.Items ?? []) as Json[]) {
    if (!e.SeriesId || (e.ParentIndexNumber ?? 0) <= 0) continue
    perShow.set(String(e.SeriesId), Math.max(perShow.get(String(e.SeriesId)) ?? 0, ms(e.UserData?.LastPlayedDate)))
  }
  if (perShow.size) {
    const shows = await getJson(
      s,
      `/Items?${qs({ userId, ids: [...perShow.keys()].join(','), fields: 'ProviderIds', enableImages: false })}`,
      undefined,
      20000,
    )
    for (const sh of (shows?.Items ?? []) as Json[]) {
      const id = Number(tmdbOf(sh))
      if (!id) continue
      out.push({
        kind: 'tv',
        tmdbId: id,
        title: String(sh.Name ?? ''),
        year: typeof sh.ProductionYear === 'number' ? sh.ProductionYear : null,
        last: perShow.get(String(sh.Id)) ?? 0,
        watched: 0,
        total: 0,
      })
    }
  }
  return out.sort((a, b) => b.last - a.last)
}
