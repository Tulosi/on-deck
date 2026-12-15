// Plex account linking + the per-user integration settings (Plex token, Seerr URL).
// The Plex token is kept in Supabase Vault (see integrations.ts), read only by the functions: it never reaches a browser.
import { admin, HttpError } from './http.ts'
import { isPrivateIp } from './netAddr.ts'
import { readIntegration } from './integrations.ts'

export const PLEX_PRODUCT = 'On Deck'

export function plexHeaders(clientId: string, token?: string): HeadersInit {
  return {
    Accept: 'application/json',
    'X-Plex-Product': PLEX_PRODUCT,
    'X-Plex-Client-Identifier': clientId,
    ...(token ? { 'X-Plex-Token': token } : {}),
  }
}

export interface Integration {
  plexToken: string | null
  plexUsername: string | null
  seerrUrl: string | null
}

export async function loadIntegration(userId: string): Promise<Integration> {
  const [integ, { data: profile }] = await Promise.all([
    readIntegration(userId, 'plex_token, plex_username'),
    admin().from('profiles').select('seerr_url').eq('user_id', userId).maybeSingle(),
  ])
  return {
    plexToken: integ?.plex_token ?? null,
    plexUsername: integ?.plex_username ?? null,
    seerrUrl: profile?.seerr_url ?? null,
  }
}

/** Validates a user-entered Seerr URL before the server fetches it (see checkPublicUrl). */
export const checkSeerrUrl = (raw: string) => checkPublicUrl(raw, 'seerr') // async: resolves the name

/**
 * Validates a user-entered server URL (Seerr, Jellyfin) before the server fetches it: public https only, no
 * credentials, no localhost / private-network addresses (so it can't be used to probe internal hosts). The name is
 * also looked up, so a public-looking name that points at a private address is refused too.
 * Errors are `<prefix>_url_invalid`, `<prefix>_url_not_https`, `<prefix>_url_private`.
 */
export async function checkPublicUrl(raw: string, prefix: string): Promise<string> {
  let url: URL
  try {
    url = new URL(raw.trim())
  } catch {
    throw new HttpError(400, `${prefix}_url_invalid`)
  }
  if (url.protocol !== 'https:') throw new HttpError(400, `${prefix}_url_not_https`)
  if (url.username || url.password) throw new HttpError(400, `${prefix}_url_invalid`)
  const host = url.hostname.toLowerCase()
  const privateHost =
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.startsWith('[') || // IPv6 literals
    (/^[\d.]+$/.test(host) && isPrivateIp(host))
  if (privateHost) throw new HttpError(400, `${prefix}_url_private`)
  // A name: look up where it points. A failed lookup isn't proof of anything (the fetch will fail on its own).
  if (!/^[\d.]+$/.test(host)) {
    const found: string[] = []
    for (const type of ['A', 'AAAA'] as const) {
      try {
        found.push(...(await Deno.resolveDns(host, type)))
      } catch {
        /* no records of this type */
      }
    }
    if (found.some(isPrivateIp)) throw new HttpError(400, `${prefix}_url_private`)
  }
  return url.origin + url.pathname.replace(/\/+$/, '')
}
