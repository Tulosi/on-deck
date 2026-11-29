// Talking to a Jellyfin server: the auth header, Quick Connect sign-in, and finding a movie / show by its TMDB
// id with this user's watch state. Plain fetch, no other imports, so it also runs under Node for local tests
// (scripts/jellyfin-check.ts) against a server on the home network.

// deno-lint-ignore no-explicit-any
type Json = any

export interface JfServer {
  /** Base URL, no trailing slash (e.g. https://jellyfin.example.com). */
  url: string
  /** Stable per On Deck user, so Jellyfin lists one "On Deck" device per person. */
  deviceId: string
  token?: string
}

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
}

/** The server's public info (no sign-in needed). Also confirms the URL really is a Jellyfin server. */
export async function publicInfo(s: JfServer): Promise<PublicInfo> {
  const res = await call(s, '/System/Info/Public')
  if (!res.ok) throw new JellyfinError(res.status === 404 ? 'jellyfin_not_jellyfin' : 'jellyfin_unreachable')
  const info = await res.json().catch(() => null)
  if (!info?.Id || !/jellyfin/i.test(String(info.ProductName ?? 'Jellyfin'))) throw new JellyfinError('jellyfin_not_jellyfin')
  return { serverId: String(info.Id), serverName: String(info.ServerName ?? 'Jellyfin'), version: String(info.Version ?? '') }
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
    const fresh = await getJson(s, `/Items/${item.Id}?${qs({ userId })}`).catch(() => item)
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
  return { lastWatched: last, watchedCount: watched.length, episodes: episodes.length, lastPlayed: lastPlayed ?? null }
}

/** The item's page in Jellyfin's web app. */
export const itemUrl = (s: JfServer, itemId: string, serverId: string) =>
  `${s.url}/web/#/details?id=${encodeURIComponent(itemId)}&serverId=${encodeURIComponent(serverId)}`
