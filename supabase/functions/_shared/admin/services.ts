// The outside services in Admin → Services: what each powers, its keys, and a test that uses given key values, so a
// new key is tried before it's saved. No Supabase calls, so the 1.0 self-hosted server can use it as it is.
import type { KeyName } from '../keys.ts'

export type ServiceId = 'tmdb' | 'igdb' | 'hardcover' | 'mdblist' | 'omdb' | 'itad' | 'ggdeals' | 'steam'

/** ok · limited (quota or rate limit; the key itself is fine) · refused (key rejected) · error (no proper answer) ·
 *  unchecked (the service doesn't answer this server, so it couldn't be tested). */
export type CheckState = 'ok' | 'limited' | 'refused' | 'error' | 'unchecked'

export interface CheckResult {
  state: CheckState
  message: string
  expiresAt?: string | null
}

export interface ServiceDef {
  id: ServiceId
  name: string
  powers: string
  /** built_in: works without setup (the admin may use their own key); needed: a whole media type depends on it. */
  need: 'built_in' | 'needed' | 'optional'
  fields: { name: KeyName; label: string; placeholder?: string }[]
  /** The page where the key is made or found. */
  keyPage: string
  note?: string
}

export const SERVICES: ServiceDef[] = [
  {
    id: 'tmdb',
    name: 'TMDB',
    powers: 'Movies and TV: search, details, posters, cast, trailers and More like this',
    need: 'built_in',
    fields: [{ name: 'TMDB_READ_TOKEN', label: 'API Read Access Token', placeholder: 'eyJhbGciOiJIUzI1NiJ9…' }],
    keyPage: 'https://www.themoviedb.org/settings/api',
  },
  {
    id: 'igdb',
    name: 'IGDB (through Twitch)',
    powers: 'Games: search, details and covers',
    need: 'needed',
    fields: [
      { name: 'TWITCH_CLIENT_ID', label: 'Client ID' },
      { name: 'TWITCH_CLIENT_SECRET', label: 'Client Secret' },
    ],
    keyPage: 'https://dev.twitch.tv/console/apps',
  },
  {
    id: 'hardcover',
    name: 'Hardcover',
    powers: 'Books: search, details and covers',
    need: 'needed',
    fields: [{ name: 'HARDCOVER_TOKEN', label: 'API token' }],
    keyPage: 'https://hardcover.app/account/api',
    note: 'Hardcover’s tokens expire. On Deck shows the date and warns two weeks before.',
  },
  {
    id: 'mdblist',
    name: 'MDBList',
    powers: 'IMDb and Rotten Tomatoes scores for movies and TV',
    need: 'optional',
    fields: [{ name: 'MDBLIST_API_KEY', label: 'API key' }],
    keyPage: 'https://mdblist.com/preferences/#api',
  },
  {
    id: 'omdb',
    name: 'OMDb',
    powers: 'A backup source for IMDb scores, used when MDBList can’t answer',
    need: 'optional',
    fields: [{ name: 'OMDB_API_KEY', label: 'API key' }],
    keyPage: 'https://www.omdbapi.com/apikey.aspx',
  },
  {
    id: 'itad',
    name: 'IsThereAnyDeal',
    powers: 'Game prices from official stores, and Steam reviews and tags',
    need: 'optional',
    fields: [{ name: 'ITAD_API_KEY', label: 'API key' }],
    keyPage: 'https://isthereanydeal.com/apps/my/',
  },
  {
    id: 'ggdeals',
    name: 'gg.deals',
    powers: 'Key-shop prices for games',
    need: 'optional',
    fields: [{ name: 'GGDEALS_API_KEY', label: 'API key' }],
    keyPage: 'https://gg.deals/settings/',
    note: 'gg.deals doesn’t answer this site’s server, so a separate job fetches key-shop prices with its own copy of the key. A key saved here can’t be tested.',
  },
  {
    id: 'steam',
    name: 'Steam',
    powers: 'Marking games you already own, and Steam library imports',
    need: 'optional',
    fields: [{ name: 'STEAM_API_KEY', label: 'Web API key' }],
    keyPage: 'https://steamcommunity.com/dev/apikey',
  },
]

export const serviceById = (id: unknown) => SERVICES.find((s) => s.id === id)

/** Plain-words problems with how a value looks, before anything is sent (null when it looks right). */
export function formatProblem(id: ServiceId, values: Partial<Record<KeyName, string>>): string | null {
  if (id === 'tmdb') {
    const v = values.TMDB_READ_TOKEN ?? ''
    if (!v.startsWith('eyJ') || v.length < 100)
      return 'That looks like the short API Key. Paste the API Read Access Token: the long one that starts with eyJ.'
  }
  return null
}

const TIMEOUT = 8000

async function get(url: string, init: RequestInit = {}): Promise<{ status: number; body: unknown } | 'timeout' | 'failed'> {
  try {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT) })
    const body = await res.json().catch(() => null)
    return { status: res.status, body }
  } catch (err) {
    return (err as Error)?.name === 'TimeoutError' ? 'timeout' : 'failed'
  }
}

const refused = (message = 'That key was refused. Check it was copied in full, with nothing extra.'): CheckResult => ({
  state: 'refused',
  message,
})
const unreachable = (name: string): CheckResult => ({
  state: 'error',
  message: `Couldn’t reach ${name} to test it. Try again in a moment.`,
})
const limited = (name: string): CheckResult => ({
  state: 'limited',
  message: `${name} accepted the key but says its limit is reached for now. It’ll work again once the limit resets.`,
})

/** Sorts an HTTP status into a result; `ok` builds the success message from the body. */
function byStatus(name: string, r: Awaited<ReturnType<typeof get>>, ok: (body: unknown) => CheckResult): CheckResult {
  if (r === 'timeout' || r === 'failed') return unreachable(name)
  if (r.status === 429) return limited(name)
  if (r.status === 401 || r.status === 403) return refused()
  if (r.status >= 400) return { state: 'error', message: `${name} answered with an error (${r.status}). Try again in a moment.` }
  return ok(r.body)
}

// deno-lint-ignore no-explicit-any
type Json = any

/** The expiry date inside a JWT (Hardcover's tokens are JWTs), or null. */
function jwtExpiry(token: string): string | null {
  try {
    const part = token.split('.')[1]
    const payload = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/')))
    return typeof payload.exp === 'number' ? new Date(payload.exp * 1000).toISOString() : null
  } catch {
    return null
  }
}

/** Tests a service with the given key values (one request or two). Never throws. */
export async function checkService(id: ServiceId, values: Partial<Record<KeyName, string>>): Promise<CheckResult> {
  switch (id) {
    case 'tmdb': {
      const r = await get('https://api.themoviedb.org/3/movie/603', {
        headers: { Authorization: `Bearer ${values.TMDB_READ_TOKEN}`, accept: 'application/json' },
      })
      return byStatus('TMDB', r, (b: Json) => ({ state: 'ok', message: `Working. Found ${b?.title ?? 'The Matrix'} (1999).` }))
    }
    case 'igdb': {
      const url = new URL('https://id.twitch.tv/oauth2/token')
      url.searchParams.set('client_id', values.TWITCH_CLIENT_ID ?? '')
      url.searchParams.set('client_secret', values.TWITCH_CLIENT_SECRET ?? '')
      url.searchParams.set('grant_type', 'client_credentials')
      const auth = await get(url.toString(), { method: 'POST' })
      if (auth === 'timeout' || auth === 'failed') return unreachable('Twitch')
      if (auth.status >= 400 || !(auth.body as Json)?.access_token)
        return refused('Twitch didn’t accept that Client ID and Client Secret. Check both, or make a new secret.')
      const r = await get('https://api.igdb.com/v4/games', {
        method: 'POST',
        headers: {
          'Client-ID': values.TWITCH_CLIENT_ID ?? '',
          Authorization: `Bearer ${(auth.body as Json).access_token}`,
          'Content-Type': 'text/plain',
        },
        body: 'fields name; where id = 1942; limit 1;',
      })
      return byStatus('IGDB', r, (b: Json) => ({ state: 'ok', message: `Working. Found ${b?.[0]?.name ?? 'a game'}.` }))
    }
    case 'hardcover': {
      const token = (values.HARDCOVER_TOKEN ?? '').replace(/^Bearer\s+/i, '')
      const r = await get('https://api.hardcover.app/v1/graphql', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', authorization: `Bearer ${token}`, 'user-agent': 'OnDeck/1.0' },
        body: JSON.stringify({ query: 'query { me { username } }' }),
      })
      const expiresAt = jwtExpiry(token)
      const result = byStatus('Hardcover', r, (b: Json) => {
        // Hardcover answers 200 with an error body when a token is wrong or has expired.
        if (b?.errors || !b?.data?.me) return refused('Hardcover refused that token. It may have expired: make a new one.')
        const who = Array.isArray(b.data.me) ? b.data.me[0]?.username : b.data.me?.username
        return { state: 'ok', message: who ? `Working. Signed in as @${who}.` : 'Working.' }
      })
      return { ...result, expiresAt }
    }
    case 'mdblist': {
      const r = await get(`https://api.mdblist.com/tmdb/movie/603?apikey=${encodeURIComponent(values.MDBLIST_API_KEY ?? '')}`)
      return byStatus('MDBList', r, (b: Json) =>
        b?.title || b?.ratings ? { state: 'ok', message: 'Working. Found scores for The Matrix.' } : refused(),
      )
    }
    case 'omdb': {
      const r = await get(`https://www.omdbapi.com/?apikey=${encodeURIComponent(values.OMDB_API_KEY ?? '')}&i=tt0133093`)
      if (r !== 'timeout' && r !== 'failed') {
        const err = String((r.body as Json)?.Error ?? '')
        if (/limit/i.test(err)) return limited('OMDb')
        if (/not activated/i.test(err))
          return refused('That key isn’t active yet. Click the activation link in the email from OMDb, then try again.')
        if (/invalid api key/i.test(err)) return refused()
      }
      return byStatus('OMDb', r, (b: Json) => (b?.Response === 'True' ? { state: 'ok', message: 'Working. Found The Matrix.' } : refused()))
    }
    case 'itad': {
      const r = await get(
        `https://api.isthereanydeal.com/games/lookup/v1?key=${encodeURIComponent(values.ITAD_API_KEY ?? '')}&appid=367520`,
      )
      return byStatus('IsThereAnyDeal', r, () => ({ state: 'ok', message: 'Working. Found Hollow Knight.' }))
    }
    case 'ggdeals': {
      const r = await get(
        `https://api.gg.deals/v1/prices/by-steam-app-id/?ids=367520&key=${encodeURIComponent(values.GGDEALS_API_KEY ?? '')}&region=us`,
      )
      if (r === 'timeout' || r === 'failed')
        return { state: 'unchecked', message: 'gg.deals didn’t answer this server, which is usual here, so the key couldn’t be tested.' }
      return byStatus('gg.deals', r, () => ({ state: 'ok', message: 'Working.' }))
    }
    case 'steam': {
      // A public profile (Valve's Robin Walker), just to see the key is accepted.
      const r = await get(
        `https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v2/?key=${encodeURIComponent(values.STEAM_API_KEY ?? '')}&steamids=76561197960435530`,
      )
      return byStatus('Steam', r, () => ({ state: 'ok', message: 'Working.' }))
    }
  }
}

/** Results that mean the key itself is fine, so it can be saved. */
export const saveable = (state: CheckState) => state === 'ok' || state === 'limited' || state === 'unchecked'
