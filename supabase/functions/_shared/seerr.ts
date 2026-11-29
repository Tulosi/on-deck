// Seerr (Overseerr / Jellyseerr / Seerr) access shared by the `seerr` and `availability` functions.
import { HttpError } from './http.ts'

export type MediaType = 'movie' | 'tv'

/** Seerr MediaStatus → our status. */
export function mapStatus(code: number | undefined): string {
  switch (code) {
    case 5:
      return 'available'
    case 4:
      return 'partial'
    case 3:
      return 'processing' // approved, being downloaded
    case 2:
      return 'pending' // requested, awaiting approval
    default:
      return 'missing'
  }
}

export async function seerrFetch(base: string, path: string, init: RequestInit = {}) {
  try {
    return await fetch(base + path, { ...init, redirect: 'manual', signal: AbortSignal.timeout(8000) })
  } catch {
    throw new HttpError(502, 'seerr_unreachable')
  }
}

/** How a request authenticates: the Plex Seerr's session cookie, or the Jellyfin Seerr's API key. */
export type SeerrAuth = Record<string, string>

/** Signs in to Seerr with the Plex token; returns the session cookie header. */
export async function login(base: string, plexToken: string): Promise<string> {
  const res = await seerrFetch(base, '/api/v1/auth/plex', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ authToken: plexToken }),
  })
  if (res.status === 401 || res.status === 403) throw new HttpError(403, 'seerr_login_denied')
  if (!res.ok) throw new HttpError(502, `seerr_login_failed_${res.status}`)
  const cookies = res.headers.getSetCookie().map((c) => c.split(';')[0])
  if (cookies.length === 0) throw new HttpError(502, 'seerr_no_session')
  return cookies.join('; ')
}

/** Headers for an API-key request, made as `userId` (Seerr's X-Api-User) when given. */
export const keyAuth = (key: string, userId?: number | null): SeerrAuth => ({
  'X-Api-Key': key,
  ...(userId ? { 'X-Api-User': String(userId) } : {}),
})

/** `auth`: a session cookie string (Plex sign-in) or headers (API key). */
export const authHeaders = (auth: string | SeerrAuth): SeerrAuth => (typeof auth === 'string' ? { Cookie: auth } : auth)

/**
 * Checks an API key and finds the Seerr user linked to this Jellyfin account (Jellyfin ids are compared without
 * dashes). Returns who requests will be made as.
 */
export async function keyUser(base: string, key: string, jellyfinUserId: string | null): Promise<{ id: number | null; name: string | null }> {
  const me = await seerrFetch(base, '/api/v1/auth/me', { headers: { ...keyAuth(key), Accept: 'application/json' } })
  if (me.status === 401 || me.status === 403) throw new HttpError(403, 'seerr_key_denied')
  if (!me.ok) throw new HttpError(502, `seerr_error_${me.status}`)
  const owner = await me.json()
  const norm = (v: unknown) => String(v ?? '').replace(/-/g, '').toLowerCase()
  if (jellyfinUserId) {
    const res = await seerrFetch(base, '/api/v1/user?take=500', { headers: { ...keyAuth(key), Accept: 'application/json' } })
    if (res.ok) {
      const users = ((await res.json())?.results ?? []) as { id: number; displayName?: string; jellyfinUserId?: string }[]
      const match = users.find((u) => u.jellyfinUserId && norm(u.jellyfinUserId) === norm(jellyfinUserId))
      if (match) return { id: match.id, name: match.displayName ?? null }
    }
  }
  return { id: null, name: owner?.displayName ?? null }
}

export async function details(base: string, auth: string | SeerrAuth, mediaType: MediaType, tmdbId: number) {
  const res = await seerrFetch(base, `/api/v1/${mediaType}/${tmdbId}`, { headers: { ...authHeaders(auth), Accept: 'application/json' } })
  if (res.status === 404) return null
  if (!res.ok) throw new HttpError(502, `seerr_error_${res.status}`)
  return await res.json()
}

