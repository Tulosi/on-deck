// IGDB (via Twitch app credentials). Server-side only: the client secret never leaves Supabase.
import { HttpError } from './http.ts'
import { key } from './keys.ts'

// deno-lint-ignore no-explicit-any
export type Json = Record<string, any>

// The Twitch access token, for the client id it was made with (a new id saved in Admin gets a new token).
let token: { clientId: string; value: string; expires: number } | null = null

async function accessToken(clientId: string): Promise<string> {
  if (token && token.clientId === clientId && Date.now() < token.expires - 60_000) return token.value
  const url = new URL('https://id.twitch.tv/oauth2/token')
  url.searchParams.set('client_id', clientId)
  url.searchParams.set('client_secret', await key('TWITCH_CLIENT_SECRET'))
  url.searchParams.set('grant_type', 'client_credentials')
  const res = await fetch(url, { method: 'POST' })
  if (!res.ok) throw new HttpError(502, `twitch_auth_${res.status}`)
  const d = await res.json()
  token = { clientId, value: d.access_token, expires: Date.now() + d.expires_in * 1000 }
  return token.value
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))

/**
 * Runs an IGDB "apicalypse" query against an endpoint (e.g. "games").
 * IGDB allows about 4 requests a second; a bulk import goes over that, so a 429 waits and retries
 * (backing off, with jitter so parallel calls don't retry in lockstep) instead of failing the title.
 */
export async function igdb(endpoint: string, query: string): Promise<Json[]> {
  const clientId = await key('TWITCH_CLIENT_ID')
  let res: Response
  for (let attempt = 0; ; attempt++) {
    res = await fetch(`https://api.igdb.com/v4/${endpoint}`, {
      method: 'POST',
      headers: {
        'Client-ID': clientId,
        Authorization: `Bearer ${await accessToken(clientId)}`,
        Accept: 'application/json',
        'Content-Type': 'text/plain',
      },
      body: query,
    })
    if (res.status !== 429 || attempt >= 5) break
    await res.body?.cancel()
    await sleep(300 * 2 ** attempt + Math.random() * 300)
  }
  if (!res.ok) {
    console.error('igdb error', res.status, await res.text().catch(() => ''))
    throw new HttpError(502, `igdb_error_${res.status}`)
  }
  return res.json()
}

export const igdbImage = (imageId: string | undefined | null, size: 't_cover_big' | 't_1080p' | 't_cover_small') =>
  imageId ? `https://images.igdb.com/igdb/image/upload/${size}/${imageId}.jpg` : null

/** IGDB "PC (Microsoft Windows)" platform id — On Deck tracks PC games only. */
export const PC = 6

/** IGDB external_game_source ids for the stores On Deck links to. */
export const STEAM_SOURCE = 1
export const GOG_SOURCE = 5

export interface IgdbMatch {
  id: number
  name: string
  year: number | null
  cover: string | null
}

/**
 * Store ids (Steam app ids, GOG product ids) → IGDB games (id, name, year, cover). On Deck's games come from IGDB,
 * so unmatched ones can't be added.
 */
export async function igdbForStore(source: number, uids: string[]): Promise<Map<string, IgdbMatch>> {
  const out = new Map<string, IgdbMatch>()
  for (let i = 0; i < uids.length; i += 200) {
    const chunk = uids.slice(i, i + 200)
    const links = await igdb(
      'external_games',
      `fields game,uid; where external_game_source = ${source} & uid = (${chunk.map((a) => `"${a}"`).join(',')}); limit 500;`,
    ).catch(() => [] as Json[])
    const gameIds = [...new Set(links.map((l) => l.game).filter(Boolean))] as number[]
    if (!gameIds.length) continue
    const games = await igdb('games', `fields name,first_release_date,cover.image_id; where id = (${gameIds.join(',')}); limit 500;`).catch(
      () => [] as Json[],
    )
    const byId = new Map(games.map((g) => [g.id as number, g]))
    for (const l of links) {
      const g = byId.get(l.game)
      if (!g || out.has(String(l.uid))) continue
      out.set(String(l.uid), {
        id: g.id,
        name: g.name,
        year: g.first_release_date ? new Date(g.first_release_date * 1000).getUTCFullYear() : null,
        cover: igdbImage(g.cover?.image_id, 't_cover_big'),
      })
    }
  }
  return out
}
