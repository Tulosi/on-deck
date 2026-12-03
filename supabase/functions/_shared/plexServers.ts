// Plex servers the user can reach, and a JSON GET helper. Shared by plex-watch and importer.
import { HttpError } from './http.ts'
import { plexHeaders } from './plex.ts'

// deno-lint-ignore no-explicit-any
type Json = any

export interface Server {
  /** Plex's machine id for the server (stable; the name can change). */
  id: string
  name: string
  /** Yours, not shared with you. */
  owned: boolean
  token: string
  uris: string[]
}

/**
 * Servers this user can reach, their own before ones shared with them, each with its remote https connections
 * (Supabase can't reach LAN addresses).
 */
export async function servers(clientId: string, plexToken: string): Promise<Server[]> {
  // Kept for a few minutes per Plex token: a warm function answering several lookups in a row (Home's Up next asks
  // about a few titles at once) then asks plex.tv once instead of every time.
  const hit = serverCache.get(plexToken)
  if (hit && Date.now() - hit.at < SERVER_TTL_MS) return hit.list
  const list = await fetchServers(clientId, plexToken)
  serverCache.set(plexToken, { at: Date.now(), list })
  return list
}

const SERVER_TTL_MS = 10 * 60_000
const serverCache = new Map<string, { at: number; list: Server[] }>()

/** The connection on each server that answered last, tried first next time (keyed by server id). */
const workingUri = new Map<string, string>()

/** A server's connections, the one that worked last time first. */
export const urisOf = (server: Server) => {
  const last = workingUri.get(server.id)
  return last && server.uris.includes(last) ? [last, ...server.uris.filter((u) => u !== last)] : server.uris
}
export const rememberUri = (server: Server, uri: string) => void workingUri.set(server.id, uri)

async function fetchServers(clientId: string, plexToken: string): Promise<Server[]> {
  const res = await fetch('https://plex.tv/api/v2/resources?includeHttps=1&includeRelay=1', {
    headers: plexHeaders(clientId, plexToken),
    signal: AbortSignal.timeout(8000),
  })
  if (res.status === 401) throw new HttpError(401, 'plex_token_invalid')
  if (!res.ok) throw new HttpError(502, 'plex_unreachable')
  const list = (await res.json()) as Json[]
  return list
    .filter((r) => String(r.provides ?? '').includes('server') && r.accessToken)
    .map((r) => ({
      id: String(r.clientIdentifier ?? r.name),
      name: r.name,
      owned: r.owned === true,
      token: r.accessToken,
      uris: ((r.connections ?? []) as Json[])
        .filter((c) => !c.local && c.protocol === 'https')
        .sort((a, b) => Number(a.relay) - Number(b.relay)) // direct before relay
        .map((c) => c.uri as string),
    }))
    .filter((s) => s.uris.length > 0)
    .sort((a, b) => Number(b.owned) - Number(a.owned))
}

export async function plexGet(uri: string, path: string, token: string, timeoutMs = 6000): Promise<Json | null> {
  try {
    const res = await fetch(uri + path, {
      headers: { Accept: 'application/json', 'X-Plex-Token': token },
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!res.ok) return null
    return await res.json()
  } catch {
    return null
  }
}
