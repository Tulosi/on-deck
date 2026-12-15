// Service keys (TMDB, IGDB, Hardcover, scores, prices, Steam): the key saved in Admin → Services if there is one,
// otherwise the server secret of the same name (how keys were set before, and how TMDB's built-in key is set).
// Saved keys are read once and kept for 5 minutes, so a key saved in Admin reaches every part within 5 minutes.
import { HttpError } from './http.ts'
import { store } from './store.ts'
import { decrypt } from './admin/crypto.ts'

export const KEY_NAMES = [
  'TMDB_READ_TOKEN',
  'TWITCH_CLIENT_ID',
  'TWITCH_CLIENT_SECRET',
  'HARDCOVER_TOKEN',
  'MDBLIST_API_KEY',
  'OMDB_API_KEY',
  'ITAD_API_KEY',
  'GGDEALS_API_KEY',
  'STEAM_API_KEY',
] as const
export type KeyName = (typeof KEY_NAMES)[number]

/** What each key powers, for the "not set up" error the app turns into words. */
const AREA: Record<KeyName, string> = {
  TMDB_READ_TOKEN: 'movies',
  TWITCH_CLIENT_ID: 'games',
  TWITCH_CLIENT_SECRET: 'games',
  HARDCOVER_TOKEN: 'books',
  MDBLIST_API_KEY: 'scores',
  OMDB_API_KEY: 'scores',
  ITAD_API_KEY: 'prices',
  GGDEALS_API_KEY: 'prices',
  STEAM_API_KEY: 'steam',
}

const TTL = 5 * 60_000
let saved: { at: number; values: Partial<Record<KeyName, string>> } | null = null
let loading: Promise<Partial<Record<KeyName, string>>> | null = null

async function loadSaved(): Promise<Partial<Record<KeyName, string>>> {
  let rows: { name: string; ciphertext: string; iv: string }[]
  try {
    rows = await store().appSecrets.list()
  } catch {
    // Table missing (before the migration) or unreadable: fall back to the server secrets.
    return {}
  }
  const values: Partial<Record<KeyName, string>> = {}
  for (const row of rows) {
    try {
      values[row.name as KeyName] = await decrypt(row.ciphertext, row.iv)
    } catch (err) {
      console.error(`saved key ${row.name} can't be read (APP_SECRET changed or missing?)`, String(err))
    }
  }
  return values
}

async function savedKeys(): Promise<Partial<Record<KeyName, string>>> {
  if (saved && Date.now() - saved.at < TTL) return saved.values
  loading ??= loadSaved().finally(() => (loading = null))
  const values = await loading
  saved = { at: Date.now(), values }
  return values
}

/** Forget what's been read, so the next read sees a key just saved or removed (this instance only). */
export function forgetKeys() {
  saved = null
}

/** The key, or null when it's set up nowhere. */
export async function keyOrNull(name: KeyName): Promise<string | null> {
  const value = (await savedKeys())[name] ?? Deno.env.get(name)
  return value ? value : null
}

/** The key, or a 503 `not_set_up_<area>` (e.g. not_set_up_games) that the app shows as "isn't set up yet". */
export async function key(name: KeyName): Promise<string> {
  const value = await keyOrNull(name)
  if (!value) throw new HttpError(503, `not_set_up_${AREA[name]}`)
  return value
}

/** Where a key comes from now: saved in Admin, a server secret, or nowhere. */
export async function keySource(name: KeyName): Promise<'saved' | 'server' | 'none'> {
  if ((await savedKeys())[name]) return 'saved'
  return Deno.env.get(name) ? 'server' : 'none'
}
