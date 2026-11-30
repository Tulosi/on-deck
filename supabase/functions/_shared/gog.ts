// Reading a user's GOG library. GOG has no official API for other apps; this reads the public profile's game list
// (the same page GOG's profile "Games" tab uses; Playnite's GOG plugin reads it too). No sign-in: it only works
// when the user's GOG profile shows their games to everyone. Undocumented, so every field is read defensively.
//   GET https://www.gog.com/u/<username>/games/stats?sort=recent_playtime&order=desc&page=N
//   → { page, pages, _embedded: { items: [{ game: { id, title, image, url }, stats: { <key>: { playtime, lastSession } } }] } }
// playtime is in minutes and only counts time played through GOG Galaxy; lastSession is an ISO date.

// deno-lint-ignore no-explicit-any
type Json = Record<string, any>

export interface GogGame {
  /** GOG product id. */
  id: string
  title: string
  /** Cover art from GOG's image server, if any. */
  image: string | null
  minutes: number
  lastPlayed: string | null
}

export type GogLibrary = { ok: true; games: Map<string, GogGame> } | { ok: false; reason: 'private' | 'not_found' | 'unavailable' }

/** GOG usernames: letters, digits, "_" and "-" (3–32 characters). */
export const GOG_USERNAME = /^[A-Za-z0-9_-]{2,40}$/

const MAX_PAGES = 40 // 50 games a page

/** The stats entry for an item (the profile owner's), wherever GOG puts it. */
function statsOf(item: Json): { minutes: number; lastPlayed: string | null } {
  const raw = item?.stats
  const entries: Json[] = !raw || typeof raw !== 'object' ? [] : 'playtime' in raw ? [raw] : (Object.values(raw) as Json[])
  let minutes = 0
  let last: string | null = null
  for (const e of entries) {
    if (!e || typeof e !== 'object') continue
    const m = Number(e.playtime)
    if (Number.isFinite(m) && m > minutes) minutes = Math.round(m)
    const t = typeof e.lastSession === 'string' ? Date.parse(e.lastSession) : NaN
    if (Number.isFinite(t) && (!last || t > Date.parse(last))) last = new Date(t).toISOString()
  }
  return { minutes, lastPlayed: last }
}

/** "//images.gog-statics.com/abc" → a usable cover URL. */
function imageOf(game: Json): string | null {
  const img = typeof game?.image === 'string' ? game.image : ''
  if (!img) return null
  const url = img.startsWith('//') ? `https:${img}` : img
  return /\.(jpe?g|png|webp)$/i.test(url) ? url : `${url}_392.jpg`
}

async function page(username: string, n: number): Promise<{ status: number; data: Json | null }> {
  const url = `https://www.gog.com/u/${encodeURIComponent(username)}/games/stats?sort=recent_playtime&order=desc&page=${n}`
  try {
    const res = await fetch(url, {
      headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (compatible; OnDeck/1.0)' },
      signal: AbortSignal.timeout(10000),
    })
    if (!res.ok) {
      await res.body?.cancel()
      return { status: res.status, data: null }
    }
    return { status: 200, data: await res.json().catch(() => null) }
  } catch {
    return { status: 0, data: null }
  }
}

/** Every game on the user's public GOG profile, keyed by GOG product id. */
export async function gogLibrary(username: string): Promise<GogLibrary> {
  if (!GOG_USERNAME.test(username)) return { ok: false, reason: 'not_found' }
  const games = new Map<string, GogGame>()
  for (let n = 1; n <= MAX_PAGES; n++) {
    const { status, data } = await page(username, n)
    if (n === 1 && status !== 200) {
      // 403: the profile (or its game list) isn't public. 404: no such user.
      return { ok: false, reason: status === 403 ? 'private' : status === 404 ? 'not_found' : 'unavailable' }
    }
    if (!data) break
    const items = (data._embedded?.items ?? []) as Json[]
    for (const it of items) {
      const id = it?.game?.id != null ? String(it.game.id) : ''
      if (!/^\d+$/.test(id)) continue
      games.set(id, { id, title: String(it.game.title ?? ''), image: imageOf(it.game), ...statsOf(it) })
    }
    if (n >= (Number(data.pages) || 1) || items.length === 0) break
  }
  return { ok: true, games }
}

